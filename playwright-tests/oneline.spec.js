import { test, expect } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

function pageUrl(file) {
  return 'file://' + path.join(root, file);
}

async function openToolbarMenu(page, name) {
  await page.waitForTimeout(200);
  await page.locator('summary.command-menu-trigger', { hasText: new RegExp(`^${name}`) }).first().click();
}

// With devices on the sheet the inspector starts closed, and its button opens it.
async function openInspector(page) {
  const toggle = page.locator('#history-sidebar-toggle');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(page.locator('#history-sidebar')).toBeVisible();
}

test('protection zones create, edit, assign, hide, and delete through the extracted domain', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('protectionZoneE2eStarted') === 'true') return;
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('protectionZoneE2eStarted', 'true');
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  await openToolbarMenu(page, 'Insert');
  await page.locator('#protection-zones-panel-toggle').click();
  await expect(page.locator('#protection-zones-panel')).toBeVisible();
  await expect(page.locator('#protection-zone-list')).toContainText('No zones');

  await page.locator('#add-protection-zone-btn').click();
  const zone = page.locator('#protection-zone-list [data-zone-id]');
  await expect(zone).toHaveCount(1);
  await expect(zone.locator('.layer-row-name')).toHaveText('Zone 1');

  await page.locator('#undo-btn').click();
  await expect(page.locator('#protection-zone-list')).toContainText('No zones');
  await page.locator('#redo-btn').click();
  await expect(zone.locator('.layer-row-name')).toHaveText('Zone 1');

  await zone.locator('.layer-row-name').dblclick();
  await zone.locator('.layer-rename-input').fill('Main Feeder Zone');
  await zone.locator('.layer-rename-input').press('Enter');
  await expect(zone.locator('.layer-row-name')).toHaveText('Main Feeder Zone');

  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  await openToolbarMenu(page, 'Insert');
  await page.locator('#protection-zones-panel-toggle').click();
  await expect(zone.locator('.layer-row-name')).toHaveText('Main Feeder Zone');

  await zone.getByRole('button', { name: 'Assign components' }).click();
  await expect(page.locator('#zone-assign-mode-banner')).toBeVisible();
  await page.locator('#zone-assign-done-btn').click();
  await expect(page.locator('#zone-assign-mode-banner')).toBeHidden();

  await zone.getByRole('button', { name: 'Hide zone' }).click();
  await expect(zone.getByRole('button', { name: 'Show zone' })).toBeVisible();
  await zone.getByRole('button', { name: 'Delete zone' }).click();
  await expect(page.locator('#protection-zone-list')).toContainText('No zones');
});

test('mobile layout keeps the canvas reachable and starts with the inspector collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  const canvas = page.locator('.oneline-canvas-scroll');
  await expect(canvas).toBeVisible();
  await expect(page.locator('#history-sidebar')).toBeHidden();

  const bounds = await canvas.boundingBox();
  expect(bounds).toBeTruthy();
  expect(bounds.y).toBeLessThan(844);
  expect(bounds.height).toBeGreaterThan(140);
});

test('drag first library item onto canvas', async ({ page }) => {
  await page.addInitScript(() => {
    if (!location.search.includes('probe=')) {
      localStorage.clear();
      sessionStorage.clear();
    }
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  const paletteLabels = await page.locator('.palette-scroll [data-testid="palette-button"] .palette-label').allTextContents();
  expect(new Set(paletteLabels).size).toBe(paletteLabels.length);
  await expect(page.locator('.palette-card:visible .no-components')).toHaveCount(0);
  const firstBtn = page.locator('[data-testid="palette-button"]').first();
  await firstBtn.waitFor({ state: 'visible' });
  const before = await page.locator('g.component').count();
  const svgBox = await page.locator('#diagram').boundingBox();
  expect(svgBox).toBeTruthy();
  await page.evaluate(({ clientX, clientY }) => {
    const button = document.querySelector('[data-testid="palette-button"]');
    const svg = document.querySelector('#diagram');
    if (!button || !svg) return;
    const dataTransfer = new DataTransfer();
    button.dispatchEvent(new DragEvent('dragstart', {
      bubbles: true,
      cancelable: true,
      dataTransfer
    }));
    svg.dispatchEvent(new DragEvent('dragover', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
      dataTransfer
    }));
    svg.dispatchEvent(new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
      dataTransfer
    }));
  }, {
    clientX: svgBox.x + 240,
    clientY: svgBox.y + 220
  });
  await expect(page.locator('g.component')).toHaveCount(before + 1);
});

test('palette exposes the complete catalog and switches ANSI/IEC symbols', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  for (const label of ['Recloser', 'Shunt Reactor', 'Feeder', 'Relay']) {
    await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  const paletteButtons = page.locator('[data-testid="palette-button"]');
  expect(await paletteButtons.count()).toBeGreaterThanOrEqual(51);

  const atsPaletteButton = page.locator('[data-testid="palette-button"][data-subtype="ats"]');
  await atsPaletteButton.click();
  const placedImage = page.locator('g.component image');
  await expect(placedImage).toHaveCount(1);
  await expect(placedImage).toHaveAttribute('href', /ATS\.svg/);
  await page.evaluate(() => {
    const select = document.getElementById('symbol-standard-select');
    select.value = 'IEC';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(placedImage).toHaveAttribute('href', /IEC_ATS\.svg/);
  await expect(page.locator('[data-testid="palette-button"][data-subtype="ats"] img').first()).toHaveAttribute('src', /IEC_ATS\.svg/);
});

test('transformer tap review shows expected voltage impact and requires approval before applying', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify({
      activeSheet: 0,
      sheets: [{
        name: 'Tap Review Fixture',
        components: [
          { id: 'source-bus', label: 'SOURCE', type: 'bus', subtype: 'Bus', busType: 'slack', baseKV: 13.8 },
          { id: 'load-bus', label: 'LOAD BUS', type: 'bus', subtype: 'Bus', busType: 'PQ', baseKV: 0.48 },
          {
            id: 'xfmr-review',
            label: 'XFMR-REVIEW',
            type: 'transformer',
            subtype: 'two_winding',
            volts_primary: 13800,
            volts_secondary: 480,
            kva: 1000,
            percent_z: 5,
            xr_ratio: 10,
            tap_ratio: 1.025,
            props: {
              volts_primary: 13800,
              volts_secondary: 480,
              kva: 1000,
              percent_z: 5,
              tap_ratio: 1.025,
              ltc: {
                enabled: true,
                min_tap_volts: 460,
                max_tap_volts: 500,
                step_percent: 0.625,
                setpoint_pu: 1
              }
            },
            impedance: { r: 0.002, x: 0.008 },
            connections: [
              { target: 'source-bus', sourcePort: 0 },
              { target: 'load-bus', sourcePort: 1 }
            ]
          },
          { id: 'review-load', label: 'LOAD-1', type: 'load', subtype: 'static_load', kw: 100, kvar: 25, connections: [{ target: 'load-bus' }] }
        ],
        connections: []
      }]
    }));
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => window.dataStore.setProjectMeta({ projectId: 'tap-review-fixture', projectName: 'Tap review fixture' }));
  await openToolbarMenu(page, 'Review');
  await page.locator('#studies-panel-btn').click();
  await page.locator('#run-tap-optimization-btn').click();
  await expect(page.locator('#transformer-tap-review')).toBeVisible();
  await expect(page.locator('#transformer-tap-review')).toContainText('What-if load-flow cases');
  await expect(page.locator('#transformer-tap-review')).toContainText('XFMR-REVIEW');
  await expect(page.locator('#transformer-tap-review')).toContainText('voltage limits 0.95 pu to 1.05 pu');

  await page.evaluate(() => {
    const provenance = window.dataStore.getStudyProvenance();
    provenance.transformerTapOptimization.calculationRevision = 'calculation-v1';
    window.dataStore.setItem('studyProvenance', provenance);
  });
  await page.locator('[data-tap-apply="1"]').click();
  await expect(page.locator('.component-modal[role="dialog"]')).toContainText('previous solver version');
  await page.locator('.component-modal[role="dialog"]').getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('#run-tap-optimization-btn').click();
  await expect.poll(() => page.evaluate(() => window.dataStore.getStudyAssessments().transformerTapOptimization?.eligible)).toBe(true);

  await page.locator('[data-tap-apply="1"]').click();
  const staleDuringApproval = page.locator('.component-modal[role="dialog"]');
  await expect(staleDuringApproval).toBeVisible();
  await page.evaluate(() => {
    const provenance = window.dataStore.getStudyProvenance();
    provenance.transformerTapOptimization.calculationRevision = 'calculation-v1';
    window.dataStore.setItem('studyProvenance', provenance);
  });
  await staleDuringApproval.getByRole('button', { name: 'Approve & Apply', exact: true }).click();
  await expect(page.locator('.component-modal[role="dialog"]')).toContainText('changed while approval was open');
  await expect.poll(() => page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.find(component => component.id === 'xfmr-review')?.tap_ratio)).toBe(1.025);
  await page.locator('.component-modal[role="dialog"]').getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('#run-tap-optimization-btn').click();
  await expect.poll(() => page.evaluate(() => window.dataStore.getStudyAssessments().transformerTapOptimization?.eligible)).toBe(true);

  const before = await page.evaluate(() => ({
    oneLine: window.dataStore.getOneLine(),
    revisions: window.dataStore.getRevisions().length
  }));
  expect(before.oneLine.sheets[0].components.find(component => component.id === 'xfmr-review')?.tap_ratio).toBe(1.025);
  const approveButton = page.locator('[data-tap-apply="1"]');
  await expect(approveButton).toHaveCount(1);
  await approveButton.click();
  const approvalDialog = page.locator('.component-modal[role="dialog"]');
  await expect(approvalDialog).toBeVisible();
  await approvalDialog.getByRole('button', { name: 'Approve & Apply', exact: true }).click();

  await page.waitForFunction(() => {
    const transformer = window.dataStore.getOneLine().sheets[0].components.find(component => component.id === 'xfmr-review');
    return Number.isFinite(Number(transformer?.tap_ratio)) && Number(transformer.tap_ratio) !== 1.025;
  });
  const after = await page.evaluate(() => ({
    transformer: window.dataStore.getOneLine().sheets[0].components.find(component => component.id === 'xfmr-review'),
    revisions: window.dataStore.getRevisions().length,
    review: window.dataStore.getStudies().transformerTapOptimization
  }));
  expect(after.transformer.tap_ratio).not.toBe(1.025);
  expect(after.revisions).toBeGreaterThan(before.revisions);
  expect(after.review.status).toBe('applied');
});

test('palette retains recent symbols and supports favorites', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  await expect(page.locator('#palette-pinned')).toBeHidden();
  await page.locator('.palette-scroll [data-testid="palette-button"][data-subtype="ats"]').click();
  const pinnedAts = page.locator('#palette-pinned [data-testid="palette-button"][data-subtype="ats"]');
  await expect(pinnedAts).toBeVisible();
  await expect(pinnedAts).toHaveAttribute('data-palette-pinned-kind', 'recent');

  await pinnedAts.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await pinnedAts.click({ button: 'right' });
  const favoriteMenuItem = page.getByRole('menuitem', { name: 'Add to Favorites', exact: true });
  expect(await favoriteMenuItem.count()).toBe(1);
  const favoriteMenuGeometry = await page.evaluate(() => {
    const menuItem = document.querySelector('#palette-context-menu [data-action="toggle-favorite"]');
    const rect = menuItem?.getBoundingClientRect();
    if (!menuItem || !rect) return null;
    const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      name: menuItem.textContent?.trim(),
      role: menuItem.getAttribute('role'),
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      hit: target === menuItem || menuItem.contains(target)
    };
  });
  expect(favoriteMenuGeometry).toMatchObject({ name: 'Add to Favorites', role: 'menuitem', hit: true });
  const favoriteX = favoriteMenuGeometry.x + favoriteMenuGeometry.width / 2;
  const favoriteY = favoriteMenuGeometry.y + favoriteMenuGeometry.height / 2;
  await page.mouse.move(favoriteX, favoriteY);
  await page.mouse.down();
  await page.mouse.up();
  await expect(pinnedAts).toHaveAttribute('data-palette-pinned-kind', 'favorite');

  await page.locator('.palette-scroll [data-testid="palette-button"][data-subtype="switchboard"]').click();
  await expect(page.locator('#palette-pinned [data-testid="palette-button"][data-subtype="switchboard"]')).toHaveAttribute('data-palette-pinned-kind', 'recent');
  await page.getByRole('button', { name: 'Clear Recent' }).click();
  await expect(pinnedAts).toHaveAttribute('data-palette-pinned-kind', 'favorite');
  await expect(page.locator('#palette-pinned [data-testid="palette-button"][data-subtype="switchboard"]')).toHaveCount(0);
});

test('canvas quick-add and repeat last symbol preserve palette workflow', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  await page.locator('[data-testid="palette-button"][data-subtype="utility"]').first().click();
  const beforeQuickAdd = await page.locator('g.component').count();
  const diagram = page.locator('#diagram');
  const bounds = await diagram.boundingBox();
  expect(bounds).toBeTruthy();
  await diagram.dispatchEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: bounds.x + 300,
    clientY: bounds.y + 240
  });
  await expect(page.getByText('Quick Add Bus', { exact: true })).toBeVisible();
  await page.getByText('Quick Add Bus', { exact: true }).click();
  const afterQuickAdd = await page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.map(comp => comp.subtype));
  expect(afterQuickAdd).toHaveLength(beforeQuickAdd + 1);
  expect(afterQuickAdd.at(-1)).toBe('bus_bus');
  await expect(page.locator('g.component')).toHaveCount(beforeQuickAdd + 1);

  await page.keyboard.press('Alt+r');
  await expect(page.locator('g.component')).toHaveCount(beforeQuickAdd + 2);
  const subtypes = await page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.map(comp => comp.subtype));
  expect(subtypes.slice(-2)).toEqual(['bus_bus', 'bus_bus']);
});

test('component labels support inline edit, cancel, and undo', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  await page.locator('[data-testid="palette-button"][data-subtype="utility"]').first().click();
  const label = page.locator('.component-label').first();
  const original = await label.textContent();
  await label.dispatchEvent('dblclick', { bubbles: true, cancelable: true });
  const editor = page.locator('.inline-label-editor-input');
  await expect(editor).toBeFocused();
  await editor.fill('UTILITY-INLINE');
  await expect(editor).toHaveValue('UTILITY-INLINE');
  await editor.press('Enter');
  await expect(editor).toHaveCount(0);
  const committedLabels = await page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.map(comp => comp.label));
  expect(committedLabels).toContain('UTILITY-INLINE');
  await expect(page.locator('.component-label').first()).toHaveText('UTILITY-INLINE');

  await page.keyboard.press('Control+z');
  await expect(page.locator('.component-label').first()).toHaveText(original || '');

  await page.locator('.component-label').first().dispatchEvent('dblclick', { bubbles: true, cancelable: true });
  await editor.fill('CANCELLED-LABEL');
  await editor.press('Escape');
  await expect(page.locator('.component-label').first()).toHaveText(original || '');
});

test('position and properties locks protect distinct editing paths', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.locator('[data-testid="palette-button"][data-subtype="utility"]').first().click();

  const image = page.locator('g.component image').first();
  const imageBox = await image.boundingBox();
  expect(imageBox).toBeTruthy();
  const openComponentMenu = async () => {
    await image.dispatchEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: imageBox.x + imageBox.width / 2,
      clientY: imageBox.y + imageBox.height / 2
    });
  };

  await openComponentMenu();
  await page.getByText('Lock Position', { exact: true }).click();
  await page.waitForFunction(() => {
    const component = window.dataStore.getOneLine().sheets[0].components[0];
    return component?.locked === true && component.positionLocked === true;
  });
  await page.locator('.component-label').first().dispatchEvent('dblclick', { bubbles: true, cancelable: true });
  await expect(page.locator('.inline-label-editor-input')).toHaveCount(0);

  await openComponentMenu();
  await page.getByText('Lock Properties', { exact: true }).click();
  await page.waitForFunction(() => window.dataStore.getOneLine().sheets[0].components[0]?.propertiesLocked === true);
  await image.dispatchEvent('dblclick', { bubbles: true, cancelable: true });
  const propertyForm = page.locator('#prop-form');
  await expect(propertyForm).toBeVisible();
  await expect(propertyForm.locator('input').first()).toBeDisabled();
  await expect(propertyForm.getByRole('button', { name: 'Apply' })).toBeDisabled();
});

const editableBreaker = (id, label, x) => ({
  id, type: 'breaker', subtype: 'lv_cb', label, x, y: 200, width: 40, height: 40,
  interrupt_rating_ka: 65, rated_voltage_kv: 0.48, voltage: 480,
  props: { interrupt_rating_ka: 65, rated_voltage_kv: 0.48 },
  ports: [{ x: 20, y: 0 }, { x: 20, y: 40 }], connections: []
});

async function openEditableBreakers(page, components) {
  await page.addInitScript(diagram => {
    if (sessionStorage.getItem('editableBreakersSeeded')) return;
    sessionStorage.setItem('editableBreakersSeeded', '1');
    localStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, { activeSheet: 0, sheets: [{ name: 'S1', components, connections: [] }] });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
}

const storedComponents = page => page.evaluate(() => window.dataStore.getOneLine().sheets[0].components);

test('every arrow-key nudge of a selected component is saved, not just the first', async ({ page }) => {
  await openEditableBreakers(page, [editableBreaker('A', 'CB-1', 100), editableBreaker('B', 'CB-2', 200), editableBreaker('C', 'CB-3', 300)]);
  await page.locator('g.component[data-id="B"]').first().click();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await storedComponents(page)).map(c => c.x)).toEqual([100, 260, 300]);
});

test('the property dialog saves label edits, including after switching devices', async ({ page }) => {
  await openEditableBreakers(page, [editableBreaker('A', 'CB-1', 100), editableBreaker('B', 'CB-2', 200)]);
  await page.locator('g.component[data-id="A"] image').first().dispatchEvent('dblclick', { bubbles: true, cancelable: true });
  const form = page.locator('#prop-modal form');
  await expect(form).toBeVisible();
  await form.locator('input[name="label"]').fill('CB-1-MAIN');
  // Switching devices applies and saves CB-1 first; the edit to CB-2 must still reach the store.
  await page.locator('#prop-modal .prop-component-option[data-component-id="B"]').click();
  await expect(form.locator('input[name="label"]')).toHaveValue('CB-2');
  await form.locator('input[name="label"]').fill('CB-2-FEEDER');
  await page.click('#prop-modal button[type="submit"]');
  await expect.poll(async () => (await storedComponents(page)).map(c => c.label)).toEqual(['CB-1-MAIN', 'CB-2-FEEDER']);
});

test('dragging aligns components with persistent snap guides and distance readout', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.locator('[data-testid="palette-button"][data-subtype="utility"]').first().click();
  await page.locator('[data-testid="palette-button"][data-subtype="lv_cb"]').first().click();

  const components = page.locator('g.component');
  const sourceBox = await components.nth(0).boundingBox();
  const movedBox = await components.nth(1).boundingBox();
  expect(sourceBox).toBeTruthy();
  expect(movedBox).toBeTruthy();
  const sourceCenterX = sourceBox.x + sourceBox.width / 2;
  const sourceCenterY = sourceBox.y + sourceBox.height / 2;
  const movedCenterX = movedBox.x + movedBox.width / 2;
  const movedCenterY = movedBox.y + movedBox.height / 2;

  await components.nth(1).locator('image').first().dispatchEvent('mousedown', {
    button: 0,
    bubbles: true,
    clientX: movedCenterX,
    clientY: movedCenterY
  });
  await page.locator('#diagram').dispatchEvent('mousemove', {
    bubbles: true,
    clientX: sourceCenterX,
    clientY: movedCenterY + 60
  });
  await expect(page.locator('.alignment-snap-guide-vertical')).toHaveCount(1);
  await expect(page.locator('.alignment-snap-readout')).toContainText('ΔX');

  // Each move redraws the guides instead of adding another set.
  await page.locator('#diagram').dispatchEvent('mousemove', {
    bubbles: true,
    clientX: sourceCenterX,
    clientY: movedCenterY + 70
  });
  await expect(page.locator('.alignment-snap-guides')).toHaveCount(1);
  await expect(page.locator('.alignment-snap-readout')).toHaveCount(1);

  await page.locator('#diagram').dispatchEvent('mouseup', {
    button: 0,
    bubbles: true,
    clientX: sourceCenterX,
    clientY: movedCenterY + 60
  });
  await page.waitForFunction(() => {
    const components = window.dataStore.getOneLine().sheets[0].components;
    return components.length === 2 && components[0].x === components[1].x;
  });
});

test('configurable shortcuts repeat commands beyond symbol placement', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.locator('[data-testid="palette-button"][data-subtype="utility"]').first().click();

  await page.keyboard.press('R');
  await page.waitForFunction(() => window.dataStore.getOneLine().sheets[0].components[0]?.rotation === 90);
  await page.keyboard.press('Alt+R');
  await page.waitForFunction(() => window.dataStore.getOneLine().sheets[0].components[0]?.rotation === 180);

  await page.evaluate(() => document.getElementById('shortcuts-btn')?.click());
  const dialog = page.getByRole('dialog', { name: 'One-Line Keyboard Shortcuts' });
  await expect(dialog).toBeVisible();
  const rotateRow = dialog.locator('.shortcut-settings-row').filter({ hasText: 'Rotate selection' });
  await rotateRow.getByRole('button', { name: 'Change' }).click();
  await page.keyboard.press('T');
  await expect(rotateRow.locator('kbd')).toHaveText('T');
  await dialog.getByRole('button', { name: 'Save Shortcuts' }).click();

  await page.keyboard.press('R');
  await page.waitForTimeout(100);
  await expect.poll(() => page.evaluate(() => window.dataStore.getOneLine().sheets[0].components[0]?.rotation)).toBe(180);
  await page.keyboard.press('T');
  await page.waitForFunction(() => window.dataStore.getOneLine().sheets[0].components[0]?.rotation === 270);
});

test('palette click places upright devices and creates provisional click connections', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });

  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  await page.locator('[data-testid="palette-button"][data-subtype="utility"]').first().click();
  await page.locator('[data-testid="palette-button"][data-subtype="switchboard"]').first().click();

  const placed = await page.evaluate(() => {
    const store = window.dataStore?.getOneLine?.();
    return (store?.sheets?.[0]?.components || []).map(comp => ({
      id: comp.id,
      subtype: comp.subtype,
      rotation: comp.rotation,
      x: comp.x,
      y: comp.y
    }));
  });
  expect(placed).toHaveLength(2);
  expect(placed.every(comp => comp.rotation === 0)).toBe(true);
  expect(placed[1].y).toBeGreaterThan(placed[0].y);

  await page.click('#connect-btn');
  await page.evaluate(([sourceId, targetId]) => {
    const dispatchConnectPointer = id => {
      const node = document.querySelector(`g.component[data-id="${id}"]`);
      if (!node) return;
      const rect = node.getBoundingClientRect();
      node.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2
      }));
    };
    dispatchConnectPointer(sourceId);
    dispatchConnectPointer(targetId);
  }, [placed[0].id, placed[1].id]);

  const connection = await page.evaluate(sourceId => {
    const store = window.dataStore?.getOneLine?.();
    const source = store?.sheets?.[0]?.components?.find(comp => comp.id === sourceId);
    return source?.connections?.[0] || null;
  }, placed[0].id);
  expect(connection).toBeTruthy();
  expect(connection.target).toBe(placed[1].id);
  expect(connection.cable?.provisional).toBe(true);
  expect(connection.cable?.tag).toContain('CBL-');

  await page.evaluate(() => {
    const connection = document.querySelector('polyline.connection');
    connection?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.connection-inspector')).toBeVisible();
  await page.locator('.connection-inspector input[name="tag"]').fill('CBL-UNIT-TEST');
  await page.locator('.connection-inspector button[type="submit"]').click();
  await page.waitForFunction(() => {
    const cable = window.dataStore?.getCables?.().find(item => item.tag === 'CBL-UNIT-TEST');
    const store = window.dataStore?.getOneLine?.();
    const source = store?.sheets?.[0]?.components?.find(comp => comp.connections?.some(conn => conn.cable?.tag === 'CBL-UNIT-TEST'));
    return !!cable && !!source;
  });
  const savedCable = await page.evaluate(() => {
    const cable = window.dataStore.getCables().find(item => item.tag === 'CBL-UNIT-TEST');
    const store = window.dataStore.getOneLine();
    const source = store.sheets[0].components.find(comp => comp.connections?.some(conn => conn.cable?.tag === 'CBL-UNIT-TEST'));
    const conn = source.connections.find(item => item.cable?.tag === 'CBL-UNIT-TEST');
    return { cable, conn };
  });
  expect(savedCable.cable.from_tag).toBeTruthy();
  expect(savedCable.conn.cable.provisional).toBe(false);
});

test('auto-build creates generated assumptions from equipment and loads', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });

  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => {
    window.dataStore.setOneLine({ activeSheet: 0, sheets: [] });
    window.dataStore.setEquipment([]);
    window.dataStore.setLoads([]);
    window.dataStore.setCables([]);
  });
  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => {
    window.dataStore.setEquipment([
      { id: 'SWBD-1', tag: 'SWBD-1', description: 'Main Switchboard', voltage: '480', category: 'Switchboard' }
    ]);
    window.dataStore.setLoads([
      { id: 'MTR-1', tag: 'MTR-1', description: 'Pump Motor', source: 'SWBD-1', loadType: 'Motor', voltage: '480', kw: '75' }
    ]);
  });

  await page.click('#auto-build-oneline-btn');
  await page.getByRole('button', { name: 'Build One-Line' }).click();
  await expect.poll(async () => page.evaluate(() => {
    const store = window.dataStore?.getOneLine?.();
    const comps = store?.sheets?.[0]?.components || [];
    const connectionCount = comps.reduce((sum, comp) => sum + (comp.connections || []).length, 0);
    const hasGeneratedAssumption = comps.some(comp => comp.generated && comp.assumptions?.length);
    return `${comps.length}:${connectionCount}:${hasGeneratedAssumption}`;
  }), { timeout: 10000 }).toBe('3:2:true');

  const built = await page.evaluate(() => {
    const store = window.dataStore.getOneLine();
    const comps = store.sheets[0].components;
    const generated = comps.filter(comp => comp.generated);
    const connectionCount = comps.reduce((sum, comp) => sum + (comp.connections || []).length, 0);
    return {
      count: comps.length,
      generated: generated.length,
      hasAssumption: generated.some(comp => comp.reviewStatus === 'assumed'),
      connectionCount,
      yValues: comps.map(comp => comp.y)
    };
  });
  expect(built.count).toBeGreaterThanOrEqual(3);
  expect(built.generated).toBeGreaterThanOrEqual(3);
  expect(built.hasAssumption).toBe(true);
  expect(built.connectionCount).toBeGreaterThanOrEqual(2);

  await expect(page.locator('.review-badge-assumption').first()).toBeVisible();
  await expect(page.locator('.readiness-card')).toContainText('%');
  await openToolbarMenu(page, 'View');
  await page.selectOption('#diagram-filter-select', 'generated');
  await expect(page.locator('g.component').first()).toBeVisible();
});

test('cross-probe URL resolves equipment tags and cable connections', async ({ page }) => {
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => {
    window.dataStore.setOneLine({
      activeSheet: 0,
      sheets: [
        {
          name: 'Probe',
          components: [
            {
              id: 'swbd-component',
              type: 'equipment',
              subtype: 'switchboard',
              label: 'SWBD-101',
              tag: 'SWBD-101',
              ref: 'SWBD-101',
              scheduleLinks: { equipment: 'SWBD-101' },
              x: 160,
              y: 180,
              rotation: 0,
              connections: [
                {
                  target: 'mtr-component',
                  cable: { tag: 'CBL-101' },
                  cableRef: 'CBL-101'
                }
              ]
            },
            {
              id: 'mtr-component',
              type: 'load',
              subtype: 'motor_load',
              label: 'MTR-101',
              tag: 'MTR-101',
              loadRef: 'MTR-101',
              scheduleLinks: { load: 'MTR-101' },
              x: 160,
              y: 320,
              rotation: 0,
              connections: []
            }
          ],
          connections: []
        }
      ]
    });
  });

  await page.goto(pageUrl('oneline.html?e2e=1&probe=SWBD-101&probeType=equipment'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await expect.poll(async () => page.evaluate(() => {
    return !!document.querySelector('g.component[data-id="swbd-component"] rect[stroke="#00f"]');
  })).toBe(true);

  await page.goto(pageUrl('oneline.html?e2e=1&probe=CBL-101&probeType=cable'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await expect(page.locator('.selected-connection')).toHaveCount(1);
  await expect(page.locator('.connection-inspector')).toBeVisible();
});

test('view controls render datablocks, state coloring, and operating overrides', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });

  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => {
    window.dataStore.setOneLine({ activeSheet: 0, sheets: [] });
    window.dataStore.setEquipment([]);
    window.dataStore.setLoads([]);
    window.dataStore.setCables([]);
  });
  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => {
    window.dataStore.setEquipment([
      { id: 'SWBD-1', tag: 'SWBD-1', description: 'Main Switchboard', voltage: '480', category: 'Switchboard' }
    ]);
    window.dataStore.setLoads([
      { id: 'MTR-1', tag: 'MTR-1', description: 'Pump Motor', source: 'SWBD-1', loadType: 'Motor', voltage: '480', kw: '75' }
    ]);
    window.dataStore.setCables([]);
  });

  await page.click('#auto-build-oneline-btn');
  await page.getByRole('button', { name: 'Build One-Line' }).click();
  await expect.poll(async () => page.locator('g.component').count(), { timeout: 10000 }).toBeGreaterThanOrEqual(3);

  await openToolbarMenu(page, 'View');
  await page.selectOption('#datablock-format-select', 'nameplate');
  await expect(page.locator('.component-datablock').first()).toBeVisible();
  await expect(page.locator('.component-datablock').first()).toContainText(/Voltage/i);

  await page.selectOption('#data-state-overlay-select', 'review');
  await expect(page.locator('.data-state-badge, .data-state-fill').first()).toBeVisible();
  await expect(page.locator('#voltage-legend')).toContainText('Data Quality');
  await page.keyboard.press('Escape');

  await page.selectOption('#operating-state-select', 'maintenance');
  const targetId = await page.evaluate(() => {
    const store = window.dataStore.getOneLine();
    return store.sheets[0].components.find(comp => comp.label === 'SWBD-1')?.id
      || store.sheets[0].components[0]?.id;
  });
  await page.locator(`g.component[data-id="${targetId}"]`).click();
  await expect(page.locator('.operating-state-card')).toBeVisible();
  await page.locator('.operating-state-card .operating-state-btn', { hasText: 'Open' }).click();
  await expect.poll(async () => page.evaluate(id => {
    const store = window.dataStore.getOneLine();
    const comp = store.sheets[0].components.find(item => item.id === id);
    return comp?.operatingStates?.maintenance?.state || '';
  }, targetId), { timeout: 5000 }).toBe('open');
  await expect(page.locator(`.operating-state-badge[data-id="${targetId}"]`)).toBeVisible();
});

test('study overlays separate result types and disclose stale provenance', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Overlay Review',
      components: [{
        id: 'bus-overlay', type: 'bus', subtype: 'bus', label: 'BUS-OVERLAY', x: 220, y: 180,
        width: 200, height: 20, voltage_mag: 0.94, interrupting_rating_ka: 25, hazAreaId: 'area-1',
        shortCircuit: { threePhaseKA: 31 },
        arcFlash: { incidentEnergy: 12.4, minimumArcRatingCalCm2: 20, boundary: 1675, clearingTime: 0.185, workingDistance: 455 },
        props: { rated_voltage_kv: 0.48, interrupting_rating_ka: 25 }, ports: [{ x: 0, y: 10 }, { x: 200, y: 10 }], connections: []
      }], connections: []
    }]
  };
  const studies = {
    loadFlow: { buses: [{ id: 'bus-overlay', Vm: 0.94 }] },
    shortCircuit: { 'bus-overlay': { threePhaseKA: 31 } },
    arcFlash: { 'bus-overlay': { incidentEnergy: 12.4, minimumArcRatingCalCm2: 20, boundary: 1675, clearingTime: 0.185, workingDistance: 455 } },
    hazAreaClassification: {
      areas: [{ id: 'area-1', label: 'Process Area', designation: 'Zone 2', iecZone: '2' }],
      equipment: [{ areaId: 'area-1', pass: true }]
    },
    _oneLineMeta: {
      loadFlow: { scenario: 'default', runAt: '2026-07-16T12:00:00.000Z', oneLineRevision: 'stale-revision' },
      shortCircuit: { scenario: 'default', runAt: '2026-07-16T12:01:00.000Z', oneLineRevision: 'stale-revision' },
      arcFlash: { scenario: 'default', runAt: '2026-07-16T12:02:00.000Z', oneLineRevision: 'stale-revision' }
    }
  };
  await page.addInitScript(({ diagram, studies, studyProvenance }) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    localStorage.setItem('base:studyResults', JSON.stringify(studies));
  }, { diagram, studies });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  // Generate the current sidecars from the browser's actual source snapshot
  // and solver payloads. The legacy _oneLineMeta above remains only as a
  // migration fixture; it cannot establish lifecycle freshness.
  const sidecars = await page.evaluate(async () => {
    const { buildStudyProvenance, captureStudyRunContext, fingerprintStudyValue } = await import('./analysis/studyLifecycle.mjs');
    const dataStore = window.dataStore;
    const studies = dataStore.getStudies();
    const projectIdentity = { projectId: window.currentProjectId || 'default', projectName: null };
    const scenario = dataStore.getCurrentScenario();
    const contextFor = studyKey => captureStudyRunContext(studyKey, {
      projectSnapshot: dataStore.getStudySourceSnapshot(studyKey),
      projectIdentity,
      scenario,
      dependencies: []
    });
    const shortCircuitContext = contextFor('shortCircuit');
    const currentShortCircuit = buildStudyProvenance(
      'shortCircuit', studies.shortCircuit, shortCircuitContext,
    );
    const arcFlashDependencies = [{
      studyKey: 'shortCircuit',
      resultHash: fingerprintStudyValue(studies.shortCircuit),
      provenanceHash: fingerprintStudyValue(currentShortCircuit),
      status: null
    }];
    const arcFlashContext = captureStudyRunContext('arcFlash', {
      projectSnapshot: dataStore.getStudySourceSnapshot('arcFlash'),
      projectIdentity,
      scenario,
      dependencies: arcFlashDependencies
    });
    const currentArcFlash = buildStudyProvenance(
      'arcFlash', studies.arcFlash, arcFlashContext,
    );
    const loadFlowContext = contextFor('loadFlow');
    const currentLoadFlow = buildStudyProvenance('loadFlow', studies.loadFlow, loadFlowContext);
    const stale = value => ({ ...value, projectSnapshotHash: 'stale-project-snapshot', inputRecord: null });
    return {
      current: {
        loadFlow: currentLoadFlow,
        shortCircuit: currentShortCircuit,
        arcFlash: currentArcFlash
      },
      stale: {
        loadFlow: stale(currentLoadFlow),
        shortCircuit: stale(currentShortCircuit),
        arcFlash: stale(currentArcFlash)
      }
    };
  });
  await page.evaluate(studyProvenance => {
    window.dataStore.setItem('studyProvenance', studyProvenance);
  }, sidecars.stale);

  const setOverlay = value => page.evaluate(nextValue => {
    const select = document.getElementById('data-state-overlay-select');
    select.value = nextValue;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await setOverlay('loadFlow');
  await expect(page.locator('#voltage-legend')).toContainText('Load Flow');
  await expect(page.locator('#voltage-legend')).toContainText('stale');
  await expect(page.locator('.data-state-fill.data-state-stale')).toBeVisible();

  await setOverlay('faultDuty');
  await expect(page.locator('#voltage-legend')).toContainText('Fault Duty');
  await expect(page.locator('#voltage-legend')).toContainText('Available fault exceeds rating');

  await setOverlay('arcFlash');
  await page.evaluate(() => {
    const toggle = document.getElementById('toggle-arcflash-label-mode');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('.af-label-badge')).toHaveCount(0);

  // A same-run dependency pair with current v2 provenance is eligible and
  // may render its current Arc Flash labels after the stale phase is checked.
  await page.evaluate(studyProvenance => {
    window.dataStore.setItem('studyProvenance', studyProvenance);
  }, {
    ...sidecars.stale,
    shortCircuit: sidecars.current.shortCircuit,
    arcFlash: sidecars.current.arcFlash
  });
  await setOverlay('arcFlash');
  await page.evaluate(() => {
    const toggle = document.getElementById('toggle-arcflash-label-mode');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('.af-label-badge')).toContainText('IE: 12.40 cal/cm²');
  await expect(page.locator('.af-label-badge')).toContainText('AFB: 1675 mm');
  await expect(page.locator('.af-label-badge')).toContainText('Clear: 0.185 s @ 455 mm');

  await page.evaluate(() => {
    const toggle = document.getElementById('toggle-haz-area');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('.haz-area-overlay')).toBeVisible();
  await expect(page.locator('#voltage-legend')).toContainText('Hazardous area: Zone 2/22');

  // Switching an overlay off takes its marks off the canvas; they are not left behind until the next study.
  await page.evaluate(() => {
    for (const id of ['toggle-haz-area', 'toggle-arcflash-label-mode']) {
      const toggle = document.getElementById(id);
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await expect(page.locator('.af-label-badge')).toHaveCount(0);
  await expect(page.locator('.haz-area-overlay, .haz-area-label, .haz-area-badge')).toHaveCount(0);
});

test('operating overlay respects ATS selected source and source availability', async ({ page }) => {
  const component = (id, type, subtype, x, y, ports, props = {}) => ({
    id, type, subtype, label: id.toUpperCase(), x, y, width: 72, height: 72,
    rotation: 0, flipped: false, ports, props: { ...props }, ...props, connections: []
  });
  const normal = component('normal-source', 'utility_source', 'utility', 80, 60, [{ x: 36, y: 72 }], { rated_voltage_kv: 0.48 });
  const emergency = component('emergency-source', 'utility_source', 'utility', 260, 60, [{ x: 36, y: 72 }], { rated_voltage_kv: 0.48 });
  const ats = component('ats-device', 'switch', 'switch_ats', 160, 190, [
    { x: 18, y: 0 }, { x: 54, y: 0 }, { x: 36, y: 72 }
  ], { selected_source: 'emergency', emergency_source_available: false, normal_source_available: true });
  const load = component('served-load', 'static_load', 'static_load_static_load', 165, 340, [{ x: 36, y: 0 }], { rated_voltage_kv: 0.48, kva: 100 });
  normal.connections.push({ target: ats.id, sourcePort: 0, targetPort: 0 });
  emergency.connections.push({ target: ats.id, sourcePort: 0, targetPort: 1 });
  ats.connections.push({ target: load.id, sourcePort: 2, targetPort: 0 });
  const diagram = { activeSheet: 0, sheets: [{ name: 'ATS', components: [normal, emergency, ats, load], connections: [] }] };
  await page.addInitScript(seed => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(seed));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => {
    const select = document.getElementById('data-state-overlay-select');
    select.value = 'operating';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('g.component[data-id="served-load"] .data-state-fill.data-state-deenergized')).toBeVisible();
  await expect(page.locator('g.component[data-id="ats-device"] .data-state-fill.data-state-energized')).toBeVisible();
});

test('connection waypoints can be placed and dragged on the one-line', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Waypoints',
      components: [
        {
          id: 'source1', type: 'utility_source', subtype: 'utility', label: 'Utility', x: 140, y: 120,
          rotation: 0, flipped: false, props: {}, connections: [{ target: 'panel1', sourcePort: 0, targetPort: 0 }]
        },
        {
          id: 'panel1', type: 'panel', subtype: 'panel', label: 'Panel', x: 420, y: 300,
          rotation: 0, flipped: false, props: {}, connections: []
        }
      ],
      connections: []
    }]
  };
  await page.addInitScript(seed => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(seed));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  const connection = page.locator('polyline.connection').first();
  await expect(connection).toBeVisible();
  const connectionBox = await connection.boundingBox();
  expect(connectionBox).toBeTruthy();
  await connection.dispatchEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: connectionBox.x + connectionBox.width / 2,
    clientY: connectionBox.y + connectionBox.height / 2
  });
  await page.getByText('Place Waypoint Here', { exact: true }).click();
  await page.waitForFunction(() => {
    const source = window.dataStore.getOneLine().sheets[0].components.find(comp => comp.id === 'source1');
    return source?.connections?.[0]?.dir && Number.isFinite(source.connections[0].mid);
  });

  await connection.dispatchEvent('click', { bubbles: true, cancelable: true });
  const handle = page.locator('.connection-waypoint-handle');
  await expect(handle).toBeVisible();
  const initialMid = await page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.find(comp => comp.id === 'source1').connections[0].mid);
  const handleBox = await handle.boundingBox();
  expect(handleBox).toBeTruthy();
  const axis = await handle.getAttribute('data-axis');
  const startX = handleBox.x + handleBox.width / 2;
  const startY = handleBox.y + handleBox.height / 2;
  const endX = axis === 'x' ? startX + 44 : startX;
  const endY = axis === 'y' ? startY + 44 : startY;
  await handle.dispatchEvent('mousedown', { bubbles: true, cancelable: true, clientX: startX, clientY: startY });
  await page.locator('#diagram').dispatchEvent('mousemove', { bubbles: true, cancelable: true, clientX: endX, clientY: endY });
  await page.locator('#diagram').dispatchEvent('mouseup', { bubbles: true, cancelable: true, clientX: endX, clientY: endY });
  await page.waitForFunction(previousMid => {
    const source = window.dataStore.getOneLine().sheets[0].components.find(comp => comp.id === 'source1');
    return source?.connections?.[0]?.mid !== previousMid;
  }, initialMid);
  const updatedMid = await page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.find(comp => comp.id === 'source1').connections[0].mid);
  expect(updatedMid % 20).toBe(0);
});

test('editing a source voltage updates inherited props and connections', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [
      {
        name: 'Voltage',
        components: [
          {
            id: 'source1',
            type: 'utility_source',
            subtype: 'utility',
            label: 'Utility',
            ref: 'SRC1',
            x: 120,
            y: 160,
            rotation: 0,
            flipped: false,
            voltage: '13800',
            props: { voltage: '13800', volts: '13800' },
            connections: [
              { target: 'bus1', sourcePort: 0, targetPort: 0 }
            ]
          },
          {
            id: 'bus1',
            type: 'bus',
            subtype: 'bus_Bus',
            label: 'Bus 1',
            ref: 'BUS1',
            x: 360,
            y: 150,
            width: 200,
            height: 20,
            rotation: 0,
            flipped: false,
            props: {},
            connections: []
          }
        ],
        connections: []
      }
    ]
  };

  await page.addInitScript(initDiagram => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(initDiagram));
  }, diagram);

  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.waitForSelector('g.component[data-id="source1"] image');
  await page.locator('g.component[data-id="source1"] image').dispatchEvent('dblclick');
  await page.getByRole('tab', { name: 'Electrical' }).click();
  const voltsInput = page.locator('#prop-modal input[name="volts"]');
  await voltsInput.waitFor();
  await voltsInput.fill('4160');
  await page.click('#prop-modal button[type="submit"]');
  await expect(page.locator('#prop-modal form')).toBeHidden();

  await page.waitForFunction(() => {
    const store = window.dataStore?.getOneLine();
    if (!store) return false;
    const sheet = store.sheets?.[0];
    if (!sheet) return false;
    const source = sheet.components?.find(c => c.id === 'source1');
    const bus = sheet.components?.find(c => c.id === 'bus1');
    const conn = source?.connections?.find(c => c.target === 'bus1');
    if (!bus || !bus.props || !conn || !conn.props) return false;
    return (
      bus.voltage === '4160'
      && bus.props.voltage === '4160'
      && bus.props.volts === '4160'
      && conn.voltage === '4160'
      && conn.props.voltage === '4160'
      && conn.props.volts === '4160'
    );
  });

  const stored = await page.evaluate(() => window.dataStore.getOneLine());
  const source = stored.sheets[0].components.find(c => c.id === 'source1');
  const bus = stored.sheets[0].components.find(c => c.id === 'bus1');
  const connection = source.connections.find(c => c.target === 'bus1');
  expect(bus.voltage).toBe('4160');
  expect(bus.props.voltage).toBe('4160');
  expect(bus.props.volts).toBe('4160');
  expect(connection.voltage).toBe('4160');
  expect(connection.props.voltage).toBe('4160');
  expect(connection.props.volts).toBe('4160');
});

test('the Alerts tab lists over-duty equipment, voltage and arc flash, and zooms to the component', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Alerts',
      components: [
        {
          id: 'bus-alert', type: 'bus', subtype: 'bus', label: 'BUS-ALERT', x: 220, y: 180,
          width: 200, height: 20, voltage_mag: 0.94, interrupting_rating_ka: 25,
          shortCircuit: { threePhaseKA: 31 },
          arcFlash: { incidentEnergy: 12.4, minimumArcRatingCalCm2: 20, boundary: 1675, clearingTime: 0.185, workingDistance: 455 },
          props: { rated_voltage_kv: 0.48, interrupting_rating_ka: 25 }, ports: [{ x: 0, y: 10 }, { x: 200, y: 10 }], connections: []
        },
        {
          id: 'bus-ok', type: 'bus', subtype: 'bus', label: 'BUS-OK', x: 220, y: 320,
          width: 200, height: 20, voltage_mag: 1.0, interrupting_rating_ka: 65,
          shortCircuit: { threePhaseKA: 12 },
          props: { rated_voltage_kv: 0.48, interrupting_rating_ka: 65 }, ports: [{ x: 0, y: 10 }, { x: 200, y: 10 }], connections: []
        }
      ],
      connections: []
    }]
  };
  const studies = {
    shortCircuit: {
      'bus-alert': { threePhaseKA: 31, prefaultKV: 0.48, impedanceProvenance: { totalR: 0.0020, totalX: 0.0100, faultBusVoltageKV: 0.48, segments: [{ type: 'source', tag: 'UTIL', method: 'thevenin', rOhm: 0.0005, xOhm: 0.006 }, { type: 'cable', tag: 'F-1', method: 'component-impedance', rOhm: 0.0015, xOhm: 0.004 }] } },
      'bus-ok': { threePhaseKA: 12, prefaultKV: 0.48 }
    },
    arcFlash: { 'bus-alert': { incidentEnergy: 12.4, minimumArcRatingCalCm2: 20, boundary: 1675, clearingTime: 0.185, workingDistance: 455 } }
  };
  await page.addInitScript(({ diagram, studies }) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    localStorage.setItem('base:studyResults', JSON.stringify(studies));
  }, { diagram, studies });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');

  await expect(page.locator('#right-rail-alerts-tab')).toHaveText('Alerts (3)');
  await openInspector(page);
  await page.locator('#right-rail-alerts-tab').click();
  await expect(page.locator('#study-alerts-summary')).toHaveText('1 critical, 2 warnings');
  const items = page.locator('#right-rail-alerts .study-alert');
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText('BUS-ALERT');
  await expect(items.first()).toContainText('31.00 kA exceeds 25.00 kA');
  await expect(page.locator('#right-rail-alerts')).not.toContainText('BUS-OK');
  const explanation = items.first().locator('details.study-alert-explanation');
  await expect(explanation).toHaveCount(1);
  await explanation.locator('summary').click();
  await expect(explanation).toContainText('Total from source to fault');
  await expect(explanation).toContainText('F-1');
  await expect(explanation).toContainText('exceeded by');
  await items.first().locator('button[data-component-id]').click();
  await expect(page.locator('#diagram .bus-handle').first()).toBeVisible();
});

test('Auto Arrange lays a multi-bus diagram out as a tree beneath its source', async ({ page }) => {
  const bus = (id, x, y) => ({
    id, type: 'bus', subtype: 'bus', label: id, x, y, width: 200, height: 20,
    props: { rated_voltage_kv: 0.48 }, ports: [{ x: 0, y: 10 }, { x: 200, y: 10 }], connections: []
  });
  // No subtype, as a generated design draws them: they must not be mistaken for sources.
  const load = (id, x, y) => ({ id, type: 'load', label: id, x, y, width: 80, height: 40, props: {}, connections: [] });
  const link = target => ({ target, sourcePort: 0, targetPort: 0 });
  const src = { id: 'u1', type: 'utility_source', label: 'U1', x: 900, y: 700, width: 80, height: 40, props: {}, connections: [link('main')] };
  const main = bus('main', 60, 600); main.connections = [link('dp1'), link('dp2')];
  const dp1 = bus('dp1', 700, 80); dp1.connections = [link('l1'), link('l2'), link('l3')];
  const dp2 = bus('dp2', 60, 300); dp2.connections = [link('l4'), link('l5')];
  const diagram = {
    activeSheet: 0,
    sheets: [{ name: 'Arrange', components: [src, main, dp1, dp2, load('l1', 20, 20), load('l2', 600, 500), load('l3', 300, 700), load('l4', 800, 40), load('l5', 40, 400)], connections: [] }]
  };
  await page.addInitScript(diagram => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => document.getElementById('auto-arrange-btn').click());
  const boxes = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#diagram g.component[data-id]')].map(g => {
    const r = g.getBoundingClientRect();
    return [g.dataset.id, { cx: r.x + r.width / 2, top: r.y, bottom: r.y + r.height, left: r.x, right: r.x + r.width }];
  })));
  expect(boxes.u1.bottom).toBeLessThanOrEqual(boxes.main.top + 1);
  expect(boxes.main.bottom).toBeLessThanOrEqual(boxes.dp1.top + 1);
  expect(Math.abs(boxes.dp1.top - boxes.dp2.top)).toBeLessThan(2);
  for (const id of ['l1', 'l2', 'l3', 'l4', 'l5']) expect(boxes[id].top).toBeGreaterThan(boxes.dp1.bottom);
  expect(boxes.l1.cx).toBeLessThan(boxes.l2.cx);
  expect(boxes.l2.cx).toBeLessThan(boxes.l3.cx);
  // each panel bus spans its own loads, and the two panels do not share columns
  expect(boxes.dp1.left).toBeLessThanOrEqual(boxes.l1.cx);
  expect(boxes.dp1.right).toBeGreaterThanOrEqual(boxes.l3.cx);
  expect(boxes.dp2.left).toBeLessThanOrEqual(boxes.l4.cx);
  expect(boxes.dp2.right).toBeGreaterThanOrEqual(boxes.l5.cx);
  expect(boxes.dp1.right).toBeLessThan(boxes.dp2.left);
});

test('exports the one-line as a standalone SVG and a PNG image', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Image Export',
      components: [
        { id: 'src', type: 'utility_source', subtype: 'utility_source', label: 'UTILITY', x: 200, y: 60, width: 80, height: 40, props: {}, ports: [{ x: 40, y: 40 }], connections: [{ target: 'bus-a', sourcePort: 0, targetPort: 0 }] },
        { id: 'bus-a', type: 'bus', subtype: 'bus', label: 'BUS-A', x: 120, y: 220, width: 240, height: 20, props: { rated_voltage_kv: 0.48 }, ports: [{ x: 120, y: 0 }, { x: 120, y: 20 }], connections: [] }
      ],
      connections: []
    }]
  };
  await page.addInitScript(diagram => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await expect(page.locator('#export-menu li[data-format="svg"]')).toHaveText('Export SVG image');

  const svgDownload = page.waitForEvent('download');
  await page.evaluate(() => document.querySelector('#export-menu li[data-format="svg"]').click());
  const svgFile = await svgDownload;
  expect(svgFile.suggestedFilename()).toBe('image-export.svg');
  const svgText = (await import('node:fs')).readFileSync(await svgFile.path(), 'utf8');
  expect(svgText.startsWith('<?xml')).toBe(true);
  expect(svgText).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svgText).toMatch(/viewBox="[-\d. ]+"/);
  expect(svgText).toContain('data-id="bus-a"');
  expect(svgText).toContain('data-id="src"');
  expect(svgText).not.toContain('grid-bg');
  expect(svgText).toContain('stroke:');
  // Labels have a white outline that must stay beneath the letters, or it hides them outside the page.
  const label = svgText.match(/<text[^>]*>(?:<tspan[^>]*>)?BUS-A</)?.[0] || '';
  expect(label).toMatch(/paint-order:\s*stroke/);

  const pngDownload = page.waitForEvent('download');
  await page.evaluate(() => document.querySelector('#export-menu li[data-format="png"]').click());
  const pngFile = await pngDownload;
  expect(pngFile.suggestedFilename()).toBe('image-export.png');
  const png = (await import('node:fs')).readFileSync(await pngFile.path());
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(png.readUInt32BE(16)).toBeGreaterThan(200);
  expect(png.readUInt32BE(20)).toBeGreaterThan(200);
});

test('the Sequence tab orders the protective devices between a fault and its source', async ({ page }) => {
  const link = target => ({ target, sourcePort: 0, targetPort: 0 });
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Sequence',
      components: [
        { id: 'src', type: 'utility_source', subtype: 'utility_source', label: 'UTILITY', x: 200, y: 20, width: 80, height: 40, props: {}, connections: [link('main')] },
        { id: 'main', type: 'breaker', subtype: 'lv_cb', label: 'MAIN', tccId: 'bussmann_lpsrksp_400', x: 212, y: 80, width: 56, height: 72, props: {}, connections: [link('bus')] },
        { id: 'bus', type: 'bus', subtype: 'bus', label: 'BUS-1', x: 120, y: 170, width: 240, height: 20, props: { rated_voltage_kv: 0.48 }, ports: [{ x: 120, y: 0 }, { x: 120, y: 20 }], connections: [link('br')] },
        { id: 'br', type: 'breaker', subtype: 'lv_cb', label: 'BRANCH', tccId: 'abb_tmax_160', x: 212, y: 210, width: 56, height: 72, props: {}, connections: [link('load')] },
        { id: 'load', type: 'static_load', subtype: 'static_load', label: 'LOAD', x: 200, y: 300, width: 80, height: 40, shortCircuit: { threePhaseKA: 3 }, props: {}, connections: [] }
      ],
      connections: []
    }]
  };
  await page.addInitScript(diagram => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await openInspector(page);
  await page.locator('#right-rail-sequence-tab').click();
  await expect(page.locator('#right-rail-sequence')).toContainText('Select a bus');
  // Dispatch the pointer events directly: Firefox reports the SVG node as outside the viewport for a real click.
  await page.evaluate(() => {
    const node = document.querySelector('g.component[data-id="load"]');
    const rect = node.getBoundingClientRect();
    for (const type of ['mousedown', 'mouseup', 'click']) {
      node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
    }
  });
  await expect(page.locator('#sequence-summary')).toContainText('3.00 kA');
  const rows = page.locator('#right-rail-sequence .sequence-table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('BRANCH');
  await expect(rows.nth(1)).toContainText('MAIN');
  await expect(page.locator('#sequence-summary')).toContainText('cleared by BRANCH');
  await expect(page.locator('#sequence-verdict')).toContainText('selectively');
});

test('the Sequence tab follows an off-page link to the source on another sheet', async ({ page }) => {
  const link = target => ({ target, sourcePort: 0, targetPort: 0 });
  const offPage = (id, subtype, linkedSheet, x, connections) => ({ id, type: 'sheet_link', subtype, label: 'FEEDER-1', x, y: 170, width: 80, height: 40, props: { link_id: 'FEEDER-1', linked_sheet: linkedSheet }, connections });
  const diagram = {
    activeSheet: 1,
    sheets: [{
      name: 'Switchboard',
      components: [
        { id: 'src', type: 'utility_source', subtype: 'utility_source', label: 'UTILITY', x: 200, y: 20, width: 80, height: 40, props: {}, connections: [link('main')] },
        { id: 'main', type: 'breaker', subtype: 'lv_cb', label: 'MAIN', tccId: 'bussmann_lpsrksp_400', x: 212, y: 80, width: 56, height: 72, props: {}, connections: [link('out')] },
        offPage('out', 'link_source', 'MCC', 200, [])
      ],
      connections: []
    }, {
      name: 'MCC',
      components: [
        offPage('in', 'link_target', 'Switchboard', 200, [link('bus')]),
        { id: 'bus', type: 'bus', subtype: 'bus', label: 'BUS-1', x: 120, y: 240, width: 240, height: 20, props: { rated_voltage_kv: 0.48 }, ports: [{ x: 120, y: 0 }, { x: 120, y: 20 }], connections: [link('br')] },
        { id: 'br', type: 'breaker', subtype: 'lv_cb', label: 'BRANCH', tccId: 'abb_tmax_160', x: 212, y: 280, width: 56, height: 72, props: {}, connections: [link('load')] },
        { id: 'load', type: 'static_load', subtype: 'static_load', label: 'LOAD', x: 200, y: 370, width: 80, height: 40, shortCircuit: { threePhaseKA: 3 }, props: {}, connections: [] }
      ],
      connections: []
    }]
  };
  await page.addInitScript(diagram => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await openInspector(page);
  await page.locator('#right-rail-sequence-tab').click();
  await page.evaluate(() => {
    const node = document.querySelector('g.component[data-id="load"]');
    const rect = node.getBoundingClientRect();
    for (const type of ['mousedown', 'mouseup', 'click']) {
      node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
    }
  });
  await expect(page.locator('#sequence-summary')).toContainText('cleared by BRANCH');
  const rows = page.locator('#right-rail-sequence .sequence-table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('MAIN');
});

test('short circuit reaches a bus on another sheet through an off-page link, run after run', async ({ page }) => {
  const link = target => ({ target, sourcePort: 0, targetPort: 0 });
  const offPage = (id, subtype, linkedSheet, connections) => ({ id, type: 'sheet_link', subtype, label: 'FEEDER-1', x: 200, y: 170, width: 80, height: 40, props: { link_id: 'FEEDER-1', linked_sheet: linkedSheet }, connections });
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Switchboard',
      components: [
        { id: 'src', type: 'utility_source', subtype: 'utility_source', label: 'UTILITY', x: 200, y: 20, width: 80, height: 40, voltage: 480, thevenin_mva: 20, xr_ratio: 10, props: {}, connections: [link('main')] },
        { id: 'main', type: 'breaker', subtype: 'lv_cb', label: 'MAIN', x: 212, y: 80, width: 56, height: 72, props: {}, connections: [link('out')] },
        offPage('out', 'link_source', 'MCC', [])
      ],
      connections: []
    }, {
      name: 'MCC',
      components: [
        offPage('in', 'link_target', 'Switchboard', [link('mcc')]),
        { id: 'mcc', type: 'bus', subtype: 'bus', label: 'MCC-1', x: 120, y: 240, width: 240, height: 20, voltage: 480, props: { rated_voltage_kv: 0.48 }, ports: [{ x: 120, y: 0 }, { x: 120, y: 20 }], connections: [] }
      ],
      connections: []
    }]
  };
  await page.addInitScript(diagram => {
    if (sessionStorage.getItem('offPageShortCircuitSeeded') === 'true') return;
    sessionStorage.setItem('offPageShortCircuitSeeded', 'true');
    localStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await openToolbarMenu(page, 'Review');
  await page.locator('#studies-panel-btn').click();
  const runShortCircuit = async () => {
    await page.evaluate(() => {
      const studies = window.dataStore.getStudies();
      delete studies.shortCircuit;
      window.dataStore.setStudies(studies);
    });
    await page.locator('#run-shortcircuit-btn').click();
    await page.waitForFunction(() => window.dataStore.getStudies().shortCircuit?.mcc);
    return page.evaluate(() => window.dataStore.getStudies().shortCircuit.mcc.threePhaseKA);
  };
  const first = await runShortCircuit();
  expect(first).toBeGreaterThan(1);
  // The second run reads the drawing with the first run's results written onto its wires.
  expect(await runShortCircuit()).toBe(first);
});

test('a selection grouped into a subsystem opens on its own sheet and studies the same', async ({ page }) => {
  test.setTimeout(120_000);
  const link = (target, sourcePort = 0, targetPort = 0) => ({ target, sourcePort, targetPort });
  const load = (id, label, x) => ({ id, type: 'load', subtype: 'load', label, x, y: 470, width: 80, height: 40, voltage: 480, kw: 40, kvar: 20, props: {}, connections: [] });
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Switchboard',
      components: [
        { id: 'src', type: 'utility_source', subtype: 'utility_source', label: 'UTILITY', x: 200, y: 20, width: 80, height: 40, voltage: 480, thevenin_mva: 20, xr_ratio: 10, props: {}, connections: [link('main')] },
        { id: 'main', type: 'breaker', subtype: 'lv_cb', label: 'MAIN', x: 212, y: 100, width: 56, height: 72, props: {}, connections: [{ ...link('fdr'), cable: { tag: 'C-FDR', conductor_size: '500 kcmil', conductor_material: 'Copper', conductors: 3, insulation_type: 'THHN', length: 60, length_ft: 60 } }] },
        { id: 'fdr', type: 'breaker', subtype: 'lv_cb', label: 'FDR', x: 212, y: 230, width: 56, height: 72, props: {}, connections: [link('mcc')] },
        { id: 'mcc', type: 'bus', subtype: 'bus', label: 'MCC-1', x: 120, y: 360, width: 240, height: 20, voltage: 480, props: { rated_voltage_kv: 0.48 }, ports: [{ x: 120, y: 0 }, { x: 120, y: 20 }], connections: [link('m1', 1, 0), link('m2', 1, 0)] },
        load('m1', 'M1', 80),
        load('m2', 'M2', 320)
      ],
      connections: []
    }]
  };
  await page.addInitScript(diagram => {
    if (sessionStorage.getItem('subsystemSeeded') === 'true') return;
    sessionStorage.setItem('subsystemSeeded', 'true');
    localStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    // The cable's data, with no ends yet: saving the one-line fills them in from the drawing.
    const { tag, ...spec } = diagram.sheets[0].components[1].connections[0].cable;
    localStorage.setItem('base:cableSchedule', JSON.stringify([{ tag, ...spec }]));
  }, diagram);
  const ready = async () => {
    await page.waitForSelector('[data-oneline-ready="1"]');
    await openToolbarMenu(page, 'Review');
    await page.locator('#studies-panel-btn').click();
  };
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await ready();
  const runShortCircuit = async () => {
    await page.evaluate(() => {
      const studies = window.dataStore.getStudies();
      delete studies.shortCircuit;
      window.dataStore.setStudies(studies);
    });
    await page.locator('#run-shortcircuit-btn').click();
    await page.waitForFunction(() => window.dataStore.getStudies().shortCircuit?.mcc);
    return page.evaluate(() => window.dataStore.getStudies().shortCircuit.mcc.threePhaseKA);
  };
  const ungrouped = await runShortCircuit();
  expect(ungrouped).toBeGreaterThan(1);

  await page.locator('g.component[data-id="fdr"]').click();
  await page.locator('g.component[data-id="mcc"]').click({ modifiers: ['Shift'] });
  await page.locator('g.component[data-id="mcc"]').click({ button: 'right' });
  await page.locator('#ctx-group-subsystem').click();
  await page.locator('input[name="promptDialogValue"]').fill('MCC Room');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.locator('.sheet-tab', { hasText: 'MCC Room' })).toBeVisible();
  // One port per wire that crossed the selection's edge (one in from MAIN, two out to the loads), and a pin for each.
  const drawn = () => page.evaluate(() => {
    const sheets = window.dataStore.getOneLine().sheets;
    const block = sheets[0].components.find(comp => comp.type === 'subsystem');
    const pins = sheets[1]?.components.filter(comp => comp.type === 'subsystem') || [];
    return {
      sheets: sheets.map(sheet => sheet.name),
      blockId: block?.id,
      ports: block?.ports?.length,
      pins: pins.map(pin => pin.props.pin).sort(),
      pinId: pins.find(pin => pin.props.pin === 1)?.id,
      parent: sheets[0].components.map(comp => comp.id).sort(),
      inside: (sheets[1]?.components || []).filter(comp => comp.type !== 'subsystem').map(comp => comp.id).sort()
    };
  });
  const grouped = await drawn();
  expect(grouped).toEqual(expect.objectContaining({ sheets: ['Switchboard', 'MCC Room'], ports: 3, pins: [1, 2, 3], inside: ['fdr', 'mcc'] }));
  expect(grouped.parent).toEqual([grouped.blockId, 'm1', 'm2', 'main', 'src'].sort());
  // Studied as if it had never been grouped, run after run.
  expect(await runShortCircuit()).toBe(ungrouped);
  expect(await runShortCircuit()).toBe(ungrouped);
  // The cable on the split wire still runs from MAIN to FDR in the cable schedule, not to the symbol.
  const cable = await page.evaluate(() => window.dataStore.getCables().find(row => row.tag === 'C-FDR'));
  expect([cable?.from_tag, cable?.to_tag]).toEqual(['MAIN', 'FDR']);

  // The same after a reload, and after the diagram is exported and imported again.
  await page.reload();
  await ready();
  expect(await drawn()).toEqual(grouped);
  expect(await runShortCircuit()).toBe(ungrouped);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => document.getElementById('diagram-export-btn').click())
  ]);
  await page.setInputFiles('#diagram-import-input', { name: 'oneline.json', mimeType: 'application/json', buffer: fs.readFileSync(await download.path()) });
  await expect.poll(() => page.evaluate(() => window.dataStore.getOneLine().sheets.length)).toBe(2);
  expect(await drawn()).toEqual(grouped);
  expect(await runShortCircuit()).toBe(ungrouped);

  await page.locator(`g.component[data-id="${grouped.blockId}"] image`).dispatchEvent('dblclick');
  await expect(page.locator('.sheet-tab.active')).toHaveText('MCC Room');
  await page.locator(`g.component[data-id="${grouped.pinId}"] image`).dispatchEvent('dblclick');
  await expect(page.locator('.sheet-tab.active')).toHaveText('Switchboard');

  await page.locator(`g.component[data-id="${grouped.blockId}"]`).click({ button: 'right' });
  await page.locator('#ctx-ungroup-subsystem').click();
  await expect(page.locator('.sheet-tab', { hasText: 'MCC Room' })).toHaveCount(0);
  expect(await page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.map(comp => comp.id).sort())).toEqual(['fdr', 'm1', 'm2', 'main', 'mcc', 'src']);
  expect(await runShortCircuit()).toBe(ungrouped);
});

test('imports a DXF drawing as components with connections', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  const pair = (code, value) => `${code}\n${value}`;
  const insert = (name, x, y) => [pair(0, 'INSERT'), pair(8, '0'), pair(2, name), pair(10, x), pair(20, y)];
  const text = (value, x, y) => [pair(0, 'TEXT'), pair(8, 'TEXT'), pair(1, value), pair(10, x), pair(20, y)];
  const line = (x1, y1, x2, y2) => [pair(0, 'LINE'), pair(8, 'WIRE'), pair(10, x1), pair(20, y1), pair(11, x2), pair(21, y2)];
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...insert('UTILITY', 500, 900), ...text('UTIL-1', 520, 940), ...insert('CB_MAIN', 500, 600), ...text('MAIN', 530, 630), ...insert('MOTOR', 500, 200), ...text('P-101', 540, 230), ...line(500, 880, 500, 620), ...line(500, 580, 500, 220), '0', 'ENDSEC', '0', 'EOF'].join('\n');
  await page.setInputFiles('#diagram-import-input', { name: 'plant.dxf', mimeType: 'application/dxf', buffer: Buffer.from(dxf) });
  await expect.poll(() => page.evaluate(() => window.dataStore.getOneLine().sheets?.[0]?.components.length ?? 0)).toBe(3);
  const imported = await page.evaluate(() => window.dataStore.getOneLine().sheets[0]);
  expect(imported.name).toBe('plant');
  expect(imported.components.map(comp => comp.label)).toEqual(['UTIL-1', 'MAIN', 'P-101']);
  expect(imported.components.reduce((sum, comp) => sum + comp.connections.length, 0)).toBe(2);
  await expect(page.locator('g.component[data-id]')).toHaveCount(3);
});

test('an over-duty alert offers a fix that applies with undo', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Fix',
      components: [{
        id: 'bus-fix', type: 'bus', subtype: 'bus', label: 'BUS-FIX', x: 220, y: 180, width: 200, height: 20,
        interrupting_rating_ka: 25, shortCircuit: { threePhaseKA: 31 },
        props: { rated_voltage_kv: 0.48, interrupting_rating_ka: 25 }, ports: [{ x: 0, y: 10 }, { x: 200, y: 10 }], connections: []
      }],
      connections: []
    }]
  };
  await page.addInitScript(diagram => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    localStorage.setItem('base:studyResults', JSON.stringify({ shortCircuit: { 'bus-fix': { threePhaseKA: 31, prefaultKV: 0.48 } } }));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await openInspector(page);
  await page.locator('#right-rail-alerts-tab').click();
  await expect(page.locator('#study-alerts-summary')).toHaveText('1 critical');
  const apply = page.locator('#right-rail-alerts .study-alert-fix');
  await expect(apply).toHaveText('Apply: set rating to 35 kA');
  await apply.click();
  await expect(page.locator('#study-alerts-summary')).toHaveText('No study alerts');
  await expect(page.locator('#study-alerts-changes')).toContainText('Resolved: BUS-FIX fault duty');
  const rating = () => page.evaluate(() => window.dataStore.getOneLine().sheets[0].components[0].props.interrupting_rating_ka);
  await expect.poll(rating).toBe(35);
  await page.evaluate(() => document.getElementById('undo-btn')?.click());
  await expect.poll(rating).toBe(25);
  await expect(page.locator('#study-alerts-summary')).toHaveText('1 critical');
  await expect(page.locator('#study-alerts-changes')).toContainText('New: BUS-FIX fault duty');
});

test('exports a review package that checks its own integrity and records a decision', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [{
      name: 'Review',
      components: [{
        id: 'bus-r', type: 'bus', subtype: 'bus', label: 'BUS-R', x: 220, y: 180, width: 200, height: 20,
        interrupting_rating_ka: 25, shortCircuit: { threePhaseKA: 31 },
        props: { rated_voltage_kv: 0.48, interrupting_rating_ka: 25 }, ports: [{ x: 0, y: 10 }, { x: 200, y: 10 }], connections: []
      }],
      connections: []
    }]
  };
  await page.addInitScript(diagram => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    localStorage.setItem('base:studyResults', JSON.stringify({ shortCircuit: { 'bus-r': { threePhaseKA: 31, impedanceProvenance: { totalR: 0.002, totalX: 0.01, faultBusVoltageKV: 0.48, segments: [{ type: 'source', tag: 'UTIL', method: 'thevenin', rOhm: 0.002, xOhm: 0.01 }] } } } }));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => { document.getElementById('export-btn')?.click(); });
  const downloadPromise = page.waitForEvent('download');
  await page.evaluate(() => document.querySelector('#export-menu [data-format="review"]')?.click());
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/review\.html$/);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ctr-review-')), 'review.html');
  await download.saveAs(file);

  const reviewer = await page.context().newPage();
  await reviewer.goto(pathToFileURL(String(file)).href);
  await expect(reviewer.locator('#integrity')).toContainText('Package intact');
  await expect(reviewer.locator('li.alert')).toContainText('BUS-R');
  await expect(reviewer.locator('li.alert')).toContainText('exceeds');
  await expect(reviewer.locator('.diagram svg')).toHaveCount(1);
  await reviewer.locator('#reviewer').fill('A. Reviewer');
  await reviewer.locator('#decision').selectOption('changes-requested');
  const recordPromise = reviewer.waitForEvent('download');
  await reviewer.locator('#record').click();
  const record = JSON.parse(fs.readFileSync(await (await recordPromise).path(), 'utf8'));
  expect(record.reviewer).toBe('A. Reviewer');
  expect(record.decision).toBe('changes-requested');
  expect(record.packageHash).toMatch(/^[0-9a-f]{64}$/);

  // Editing the file makes the check fail.
  const original = fs.readFileSync(file, 'utf8');
  const tampered = original.replace('"critical":1', '"critical":0');
  expect(tampered).not.toBe(original);
  const tamperedPath = file + '.tampered.html';
  fs.writeFileSync(tamperedPath, tampered);
  await reviewer.goto(pathToFileURL(tamperedPath).href);
  await expect(reviewer.locator('#integrity')).toContainText('Package has been modified');
});

test('imports a vector PDF drawing from its text labels', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  // Build a small vector PDF in the page with the bundled jsPDF, then import it as a file.
  const bytes = await page.evaluate(async () => {
    const { jsPDF } = await import('./dist/vendor/jspdf.umd.min.js').catch(() => ({}));
    const Pdf = jsPDF || window.jspdf?.jsPDF || window.jsPDF;
    if (!Pdf) return null;
    const doc = new Pdf({ unit: 'pt', format: [612, 792] });
    doc.setFontSize(12);
    doc.text('UTILITY', 300, 60, { align: 'center' });
    doc.text('CB-MAIN', 300, 190, { align: 'center' });
    doc.text('MOTOR M-1', 300, 330, { align: 'center' });
    doc.line(300, 70, 300, 170);
    doc.line(300, 200, 300, 310);
    return Array.from(new Uint8Array(doc.output('arraybuffer')));
  });
  test.skip(!bytes, 'jsPDF is not available on this page to build the fixture');
  await page.setInputFiles('#diagram-import-input', { name: 'plant.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
  await expect.poll(() => page.evaluate(() => window.dataStore.getOneLine().sheets?.[0]?.components?.length ?? 0), { timeout: 15000 }).toBe(3);
  const imported = await page.evaluate(() => window.dataStore.getOneLine().sheets[0]);
  expect(imported.name).toBe('plant');
  expect(imported.components.map(comp => comp.type).sort()).toEqual(['breaker', 'motor_load', 'utility_source']);
  expect(imported.components.reduce((sum, comp) => sum + comp.connections.length, 0)).toBe(2);
});

test('an alert from a run the diagram has since changed says so and offers no fix', async ({ page }) => {
  const diagram = { activeSheet: 0, sheets: [{ name: 'S', connections: [], components: [
    { id: 'src', type: 'utility_source', subtype: 'utility', label: 'UTIL', x: 140, y: 40, props: { volts: 480, baseKV: 0.48, kV: 0.48, thevenin_mva: 10, mva: 10, short_circuit_capacity: 10, xr_ratio: 10 }, ports: [{ x: 32, y: 64 }], connections: [{ target: 'bus', sourcePort: 0, targetPort: 0 }] },
    { id: 'bus', type: 'bus', subtype: 'bus', label: 'BUS-1', x: 100, y: 240, width: 200, height: 20, baseKV: 0.48, props: { rated_voltage_kv: 0.48, interrupting_rating_ka: 10 }, ports: [{ x: 100, y: 0 }, { x: 100, y: 20 }], connections: [] }
  ] }] };
  await page.addInitScript(seed => {
    if (sessionStorage.getItem('staleAlertE2eStarted') === 'true') return;
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('staleAlertE2eStarted', 'true');
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(seed));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => document.getElementById('run-shortcircuit-btn').click());
  await openInspector(page);
  await page.locator('#right-rail-alerts-tab').click();
  const alert = page.locator('#right-rail-alerts .study-alert').first();
  await expect(alert).toContainText('exceeds 10.00 kA rating');
  await expect(alert).not.toContainText('stale');
  await expect(page.locator('#right-rail-alerts .study-alert-fix')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.dataStore.getStudyAssessment('shortCircuit')?.freshness)).toBe('current');

  await page.evaluate(() => {
    const stored = window.dataStore.getOneLine();
    const source = stored.sheets[0].components[0];
    source.props.thevenin_mva = 5;
    source.props.mva = 5;
    source.props.short_circuit_capacity = 5;
    window.dataStore.setOneLine(stored);
  });
  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  await openInspector(page);
  await page.locator('#right-rail-alerts-tab').click();
  await expect(alert).toContainText('out of date, run the study again');
  await expect(page.locator('#right-rail-alerts .study-alert-fix')).toHaveCount(0);
});

test('undo after deleting a sheet leaves the remaining sheet alone', async ({ page }) => {
  const breaker = (id, label, x) => ({ id, type: 'breaker', subtype: 'lv_cb', label, x, y: 100, width: 56, height: 72, props: {}, connections: [] });
  const diagram = {
    activeSheet: 0,
    sheets: [
      { name: 'Main', components: [breaker('a', 'MAIN-A', 100), breaker('b', 'MAIN-B', 300)], connections: [] },
      { name: 'Scratch', components: [breaker('t', 'TEMP', 200)], connections: [] }
    ]
  };
  await page.addInitScript(diagram => {
    if (sessionStorage.getItem('deleteSheetSeeded') === 'true') return;
    sessionStorage.setItem('deleteSheetSeeded', 'true');
    localStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  const stored = () => page.evaluate(() => window.dataStore.getOneLine().sheets.map(sheet => ({ name: sheet.name, labels: sheet.components.map(comp => comp.label) })));
  const main = { name: 'Main', labels: ['MAIN-A', 'MAIN-B'] };

  // An edit on the Scratch sheet leaves an undo step behind.
  await page.locator('.sheet-tab', { hasText: 'Scratch' }).click();
  await page.locator('g.component[data-id="t"]').click();
  await page.keyboard.press('ArrowRight');
  await openToolbarMenu(page, 'Sheet');
  await page.locator('#delete-sheet-btn').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.sheet-tab')).toHaveCount(1);
  expect(await stored()).toEqual([main]);

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  expect(await stored()).toEqual([main]);
  await expect(page.locator('g.component[data-id="a"]')).toHaveCount(1);
  await expect(page.locator('g.component[data-id="t"]')).toHaveCount(0);
});

test('a pasted or duplicated switchboard becomes its own equipment row and leaves the original alone', async ({ page }) => {
  const diagram = {
    activeSheet: 0,
    sheets: [{ name: 'Main', connections: [], components: [
      { id: 'nA', type: 'equipment', subtype: 'switchboard', label: 'SWBD-1', ref: 'EQ-1', scheduleLinks: { equipment: 'EQ-1' }, equipmentRef: 'EQ-1', rating: 800, x: 100, y: 100, width: 80, height: 60, props: {}, connections: [] }
    ] }]
  };
  await page.addInitScript(diagram => {
    if (sessionStorage.getItem('copySeeded') === 'true') return;
    sessionStorage.setItem('copySeeded', 'true');
    localStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    localStorage.setItem('base:equipment', JSON.stringify([{ id: 'EQ-1', tag: 'SWBD-1', description: 'Main switchboard', rating: 800 }]));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  const state = () => page.evaluate(() => ({
    components: window.dataStore.getOneLine().sheets[0].components.map(comp => ({ id: comp.id, label: comp.label, ref: comp.ref })),
    equipment: window.dataStore.getEquipment().map(row => ({ id: row.id, tag: row.tag }))
  }));

  await page.locator('g.component[data-id="nA"]').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await state()).components.length).toBe(2);
  let seen = await state();
  const copy = seen.components.find(comp => comp.id !== 'nA');
  // The original keeps its link and its row; the copy has a row of its own, under its new label.
  expect(seen.components.find(comp => comp.id === 'nA')).toEqual({ id: 'nA', label: 'SWBD-1', ref: 'EQ-1' });
  expect(copy.ref).toBeUndefined();
  expect(seen.equipment).toEqual([{ id: 'eq-1', tag: 'SWBD-1' }, { id: copy.id, tag: copy.label }]);

  // The copy sits a grid step down and right of the original, so right-click the original's uncovered corner.
  await page.locator('g.component[data-id="nA"]').click({ button: 'right', position: { x: 2, y: 2 } });
  await page.locator('#context-menu li[data-action="duplicate"]').click();
  await expect.poll(async () => (await state()).components.length).toBe(3);
  seen = await state();
  expect(seen.equipment).toHaveLength(3);
  expect(seen.equipment[0]).toEqual({ id: 'eq-1', tag: 'SWBD-1' });
  expect(new Set(seen.equipment.map(row => row.tag)).size).toBe(3);

  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  expect((await state()).equipment).toEqual(seen.equipment);
});

test('a pasted wire is a new circuit, not a second end of the original cable', async ({ page }) => {
  const cable = { tag: 'C-1', conductor_size: '500 kcmil', conductor_material: 'Copper', conductors: 3, insulation_type: 'THHN', length: 60, length_ft: 60 };
  const breaker = (id, label, y, connections) => ({ id, type: 'breaker', subtype: 'lv_cb', label, x: 100, y, width: 56, height: 72, props: {}, connections });
  const diagram = {
    activeSheet: 0,
    sheets: [{ name: 'Main', connections: [], components: [
      breaker('a', 'CB-1', 100, [{ target: 'b', sourcePort: 0, targetPort: 0, cable }]),
      breaker('b', 'CB-2', 260, [])
    ] }]
  };
  await page.addInitScript(diagram => {
    if (sessionStorage.getItem('copyWireSeeded') === 'true') return;
    sessionStorage.setItem('copyWireSeeded', 'true');
    localStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
    const { tag, ...spec } = diagram.sheets[0].components[0].connections[0].cable;
    localStorage.setItem('base:cableSchedule', JSON.stringify([{ tag, ...spec }]));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.locator('g.component[data-id="a"]').click();
  await page.locator('g.component[data-id="b"]').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(() => page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.length)).toBe(4);
  const cables = await page.evaluate(() => window.dataStore.getCables().map(row => ({ tag: row.tag || '', from: row.from_tag, to: row.to_tag })));
  // C-1 still runs CB-1 to CB-2; the copied wire is a separate row between the copies.
  expect(cables).toHaveLength(2);
  expect(cables).toContainEqual({ tag: 'C-1', from: 'CB-1', to: 'CB-2' });
  const other = cables.find(row => row.tag !== 'C-1');
  expect([other.from, other.to]).not.toContain('CB-1');
  expect([other.from, other.to]).not.toContain('CB-2');
});

test('a collaborator\'s edit does not cost the diagram its layers, zones or background image', async ({ page }) => {
  const breaker = (id, label, x) => ({ id, type: 'breaker', subtype: 'lv_cb', label, x, y: 100, width: 56, height: 72, props: {}, connections: [] });
  const diagram = {
    activeSheet: 0,
    sheets: [
      { name: 'Main', components: [breaker('a', 'CB-A', 100), breaker('b', 'CB-B', 300)], connections: [], layers: [{ id: 'L1', name: 'Existing', visible: true }], protectionZones: [{ id: 'z1', name: 'Bus diff 87B', componentIds: ['a'] }] },
      { name: 'MCC', components: [breaker('c', 'CB-C', 200)], connections: [], layers: [{ id: 'L2', name: 'Future', visible: false }], protectionZones: [{ id: 'z2', name: 'MCC zone', componentIds: ['c'] }], backgroundImage: { url: 'data:image/png;base64,iVBORw0KGgo=', opacity: 0.4, visible: true } }
    ]
  };
  await page.addInitScript(diagram => {
    if (sessionStorage.getItem('remoteSeeded') === 'true') return;
    sessionStorage.setItem('remoteSeeded', 'true');
    localStorage.clear();
    localStorage.setItem('onelineTourDone', 'true');
    localStorage.setItem('base:oneLineDiagram', JSON.stringify(diagram));
  }, diagram);
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  const stored = () => page.evaluate(() => window.dataStore.getOneLine().sheets.map(sheet => ({
    name: sheet.name,
    layers: (sheet.layers || []).map(layer => layer.id),
    zones: (sheet.protectionZones || []).map(zone => zone.id),
    background: !!sheet.backgroundImage,
    x: Object.fromEntries(sheet.components.map(comp => [comp.id, comp.x]))
  })));
  const whole = [
    { name: 'Main', layers: ['L1', 'L3'], zones: ['z1'], background: false, x: { a: 120, b: 340 } },
    { name: 'MCC', layers: ['L2'], zones: ['z2'], background: true, x: { c: 200 } }
  ];

  // The engineer has CB-A selected when a collaborator moves CB-B and adds a layer on the sheet being shown.
  await page.locator('g.component[data-id="a"]').click();
  await page.evaluate(() => {
    const next = JSON.parse(JSON.stringify(window.dataStore.getOneLine()));
    next.sheets[0].components.find(comp => comp.id === 'b').x = 340;
    next.sheets[0].layers.push({ id: 'L3', name: 'Collaborator', visible: true });
    window.dataStore.setOneLine(next);
    document.dispatchEvent(new CustomEvent('ctr:remote-applied', { detail: { projectId: 'default' } }));
  });
  // The selection carries over to the rebuilt sheet, and the next edit saves the whole diagram: nothing the collaborator left may be lost.
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await stored())[0].x.a).toBe(120);
  expect(await stored()).toEqual(whole);

  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  expect(await stored()).toEqual(whole);
});

test('the next edit after a load flow run keeps the new voltages', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('loadFlowOverlayE2eStarted') === 'true') return;
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('loadFlowOverlayE2eStarted', 'true');
    localStorage.setItem('onelineTourDone', 'true');
  });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  await page.evaluate(() => window.dataStore.setOneLine({ activeSheet: 0, sheets: [{ name: 'S1', components: [
    { id: 'SRC', type: 'bus', busType: 'slack', baseKV: 0.48, Vm: 1, Va: 0, label: 'SRC', x: 100, y: 100, voltage_mag: 0.97, connections: [{ target: 'B2', sourcePort: 0 }] },
    { id: 'B2', type: 'bus', busType: 'PQ', baseKV: 0.48, Vm: 1, Va: 0, label: 'B2', x: 300, y: 100, load: { kw: 100, kvar: 30 }, voltage_mag: 0.97, connections: [] }
  ], connections: [] }] }));
  await page.reload();
  await page.waitForSelector('[data-oneline-ready="1"]');
  const voltages = () => page.evaluate(() => window.dataStore.getOneLine().sheets[0].components.map(comp => comp.voltage_mag));
  expect(await voltages()).toEqual([0.97, 0.97]);

  await page.evaluate(() => document.getElementById('run-loadflow-btn').click());
  await expect.poll(voltages).toEqual([1, 1]);

  await page.keyboard.press('Control+a');
  await page.keyboard.press('ArrowRight');
  // Nudges save once the burst ends; wait for that save before checking it kept the voltages.
  await expect.poll(() => page.evaluate(() => window.dataStore.getOneLine().sheets[0].components[0].x)).not.toBe(100);
  expect(await voltages()).toEqual([1, 1]);
});

test('leaves most of a 1440 by 900 window to the drawing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.clear(); localStorage.setItem('onelineTourDone', 'true'); });
  await page.goto(pageUrl('oneline.html?e2e=1'));
  await page.waitForSelector('[data-oneline-ready="1"]');
  const heightOf = async selector => (await page.locator(selector).boundingBox()).height;
  // The two bars used to wrap, which left about 390 px.
  expect.soft(await heightOf('.oneline-command-header')).toBeLessThan(70);
  expect.soft(await heightOf('.refined-toolbar')).toBeLessThan(70);
  expect.soft(await heightOf('.oneline-canvas-scroll')).toBeGreaterThan(540);
});
