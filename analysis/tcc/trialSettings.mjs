// @ts-check
/**
 * Trip settings tried on the chart for a One-Line device. They are kept apart from the settings the studies use
 * (`trialSettings` in the saved TCC data), until "Apply to One-Line" writes them down.
 */
import { formatSettingLabel, formatSettingValue, valuesEqual } from './settingModel.mjs';
import { componentTripSettings, mergeTripSettings } from './tripSettingsModel.mjs';

/** @param {any} component @param {any} saved @returns {Record<string, any> | null} */
const trialOf = (component, saved) => {
  const trial = saved?.trialSettings?.[component?.id];
  // A trial of a device that has since been swapped for another says nothing about the new one.
  return trial && trial.tccId === component?.tccId ? trial.settings || {} : null;
};

/** What the chart shows for a component: the settings on trial, or those the studies use. @param {any} component @param {any} saved */
export const shownTripSettings = (component, saved) => trialOf(component, saved) || componentTripSettings(component, saved);

/**
 * Take the settings of One-Line devices out of what is about to be saved, and hold them as a trial.
 * @param {any} saved @param {any[]} records `{ entry, overrides }`, as read from the page
 * @returns {{ saved: any, records: any[] }} `records` are those that may be saved: the ones of library devices
 */
export function holdTrialSettings(saved, records) {
  const trialSettings = { ...(saved.trialSettings || {}) };
  records.filter(record => record?.entry?.kind === 'component').forEach(record => {
    const id = record.entry.componentId;
    const changed = mergeTripSettings(saved, [record]).changedComponents;
    if (Object.hasOwn(changed, id)) trialSettings[id] = { tccId: record.entry.baseDeviceId, settings: changed[id] };
    else delete trialSettings[id];
  });
  const { trialSettings: _held, ...rest } = saved;
  return {
    saved: Object.keys(trialSettings).length ? { ...rest, trialSettings } : rest,
    records: records.filter(record => record?.entry?.kind !== 'component'),
  };
}

/** The trials as records to save, for "Apply to One-Line". @param {any} saved @param {any[]} entries */
export const trialRecords = (saved, entries) => entries
  .filter(entry => entry.kind === 'component' && trialOf(entry.component, saved))
  .map(entry => ({ entry, overrides: { ...trialOf(entry.component, saved) } }));

/** What applying would change, in words. @param {any} saved @param {any[]} entries @returns {Array<{ name: string, changes: string[] }>} */
export function trialChanges(saved, entries) {
  return trialRecords(saved, entries).map(({ entry, overrides }) => {
    const before = componentTripSettings(entry.component, saved);
    const defaults = entry.baseDevice?.settings || {};
    const fields = [...new Set([...Object.keys(before), ...Object.keys(overrides)])];
    const changes = fields.map(field => [field, before[field] ?? defaults[field], overrides[field] ?? defaults[field]])
      .filter(([, from, to]) => !valuesEqual(from, to))
      .map(([field, from, to]) => `${formatSettingLabel(field, entry.baseDevice)} ${formatSettingValue(from) || 'not set'} to ${formatSettingValue(to) || 'not set'}`);
    return { name: entry.name, changes };
  }).filter(item => item.changes.length);
}
