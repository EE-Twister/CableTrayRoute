import { withRowVoltage } from './oneLineComponentRatings.mjs';
import { cableRacewayUses, listRacewayNames, racewayLabel } from './racewayReferences.mjs';
import { findMissingRacewayAssignments } from './racewayAssignments.mjs';

const ENTITY_COLLECTIONS = new Set(['equipment', 'panels', 'loads']);
const LOAD_REFERENCE_FIELDS = ['source', 'panelId', 'equipmentRef'];
const CABLE_SOURCE_FIELDS = ['from', 'from_tag', 'fromTag', 'source', 'source_tag', 'sourceTag'];
const CABLE_TARGET_FIELDS = ['to', 'to_tag', 'toTag', 'target', 'destination', 'load', 'load_tag', 'loadTag'];
// The names one cable end can be stored under, the one the schedule shows first.
const CABLE_ENDS = [
  { tags: ['from_tag', 'fromTag', 'from', 'source_tag', 'sourceTag', 'source'], link: 'sourceEquipmentId' },
  { tags: ['to_tag', 'toTag', 'to', 'load_tag', 'loadTag', 'target', 'destination'], link: 'targetEquipmentId' }
];
const CABLE_REFERENCE_FIELDS = [...CABLE_SOURCE_FIELDS, ...CABLE_TARGET_FIELDS];
const COMPONENT_LINK_KEYS = {
  equipment: { scheduleKey: 'equipment', directKey: 'equipmentRef' },
  panels: { scheduleKey: 'panel', directKey: 'panelRef' },
  loads: { scheduleKey: 'load', directKey: 'loadRef' }
};

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function text(value) {
  return String(value ?? '').trim();
}

function token(value) {
  return text(value).toLowerCase();
}

function recordTokens(record, { includeId = true } = {}) {
  const values = [record?.tag, record?.ref, record?.name];
  if (includeId) values.push(record?.id);
  return new Set(values.map(token).filter(Boolean));
}

function displayIdentity(record) {
  return text(record?.tag || record?.ref || record?.name || record?.id);
}

function stableId(record) {
  return text(record?.id);
}

function sameToken(value, tokens) {
  const normalized = token(value);
  return Boolean(normalized && tokens.has(normalized));
}

/**
 * Build a lookup from an old tag to the rename it should follow. One save can
 * rename several records, and a new tag can be another record's old one (MCC-1
 * and MCC-2 swapped, or a whole lineup renumbered), so every reference is
 * matched once against the tags as they were before the save, never against an
 * already renamed value.
 *
 * A record's id or secondary name does not match while another record shows it
 * as its tag: that reference belongs to the other record. When several records
 * show the same tag, `linkedId` (the reference's stable link) decides.
 * @returns {(value: unknown, linkedId?: unknown) => object|undefined}
 */
function renameFinder(previousRecords, renames) {
  const shownBy = new Map();
  (Array.isArray(previousRecords) ? previousRecords : []).forEach(record => {
    const shown = token(displayIdentity(record));
    if (!shown) return;
    if (!shownBy.has(shown)) shownBy.set(shown, new Set());
    shownBy.get(shown).add(token(stableId(record)));
  });
  const candidates = new Map();
  renames.forEach(rename => rename.oldTokens.forEach(oldToken => {
    const owners = shownBy.get(oldToken);
    if (owners && !owners.has(token(rename.id))) return;
    if (!candidates.has(oldToken)) candidates.set(oldToken, []);
    candidates.get(oldToken).push(rename);
  }));
  return (value, linkedId) => {
    const oldToken = token(value);
    const matches = candidates.get(oldToken);
    if (!matches) return undefined;
    const link = token(linkedId);
    if (link && shownBy.get(oldToken)?.size > 1) return matches.find(rename => token(rename.id) === link);
    return matches[0];
  };
}

function renameMatchingFields(record, fields, findRename, linkedId) {
  let changed = false;
  fields.forEach(field => {
    const rename = findRename(record?.[field], linkedId);
    if (!rename) return;
    record[field] = rename.replacement;
    changed = true;
  });
  return changed;
}

function collectionChanges(previousRecords = [], nextRecords = []) {
  const previousById = new Map((Array.isArray(previousRecords) ? previousRecords : [])
    .filter(record => stableId(record))
    .map(record => [token(record.id), record]));
  const nextById = new Map((Array.isArray(nextRecords) ? nextRecords : [])
    .filter(record => stableId(record))
    .map(record => [token(record.id), record]));
  const renames = [];
  const deletions = [];
  previousById.forEach((previous, id) => {
    const next = nextById.get(id);
    if (!next) {
      deletions.push({ id: stableId(previous), previous, oldTokens: recordTokens(previous) });
      return;
    }
    const before = displayIdentity(previous);
    const after = displayIdentity(next);
    if (before && after && token(before) !== token(after)) {
      renames.push({
        id: stableId(previous),
        previous,
        next,
        replacement: after,
        oldTokens: recordTokens(previous),
        oldDisplayTokens: recordTokens(previous, { includeId: false })
      });
    }
  });
  return { renames, deletions };
}

function updateComponentForRename(component, collection, renamesById, findRename) {
  const link = COMPONENT_LINK_KEYS[collection];
  if (!link) return false;
  const rename = renamesById.get(token(component?.entityId))
    || findRename(component?.scheduleLinks?.[link.scheduleKey], component?.entityId)
    || findRename(component?.[link.directKey], component?.entityId);
  if (!rename) return false;
  let changed = false;
  if (component.scheduleLinks?.[link.scheduleKey]
    && token(component.scheduleLinks[link.scheduleKey]) !== token(rename.id)
    && sameToken(component.scheduleLinks[link.scheduleKey], rename.oldDisplayTokens)) {
    component.scheduleLinks[link.scheduleKey] = rename.replacement;
    changed = true;
  }
  if (component[link.directKey]
    && token(component[link.directKey]) !== token(rename.id)
    && sameToken(component[link.directKey], rename.oldDisplayTokens)) {
    component[link.directKey] = rename.replacement;
    changed = true;
  }
  ['tag', 'label', 'ref'].forEach(field => {
    if (sameToken(component[field], rename.oldDisplayTokens)) {
      component[field] = rename.replacement;
      changed = true;
    }
  });
  if (sameToken(component.props?.tag, rename.oldDisplayTokens)) {
    component.props.tag = rename.replacement;
    changed = true;
  }
  return changed;
}

function detachDeletedComponent(component, collection, deletion) {
  const link = COMPONENT_LINK_KEYS[collection];
  if (!link) return false;
  const linked = token(component?.entityId) === token(deletion.id)
    || sameToken(component?.scheduleLinks?.[link.scheduleKey], deletion.oldTokens)
    || sameToken(component?.[link.directKey], deletion.oldTokens)
    || ['tag', 'label', 'ref'].some(field => sameToken(component?.[field], deletion.oldTokens));
  if (!linked) return false;
  delete component.entityId;
  component.referenceStatus = 'orphaned';
  component.orphanedEntityId = deletion.id;
  return true;
}

/**
 * Follow a cable's new tag, or mark its deletion, on the drawing itself: a
 * cable symbol or the cable on a component's wire. The per-sheet connection
 * list is rebuilt from these on every One-Line save.
 */
function updateDrawnCable(holder, tagFields, changes) {
  // By the tag shown, not the id: after an exchange one row's id is another row's tag.
  const matches = change => (holder.circuitId
    ? token(holder.circuitId) === token(change.id)
    : tagFields.some(([owner, field]) => sameToken(owner?.[field], recordTokens(change.previous, { includeId: false }))));
  // At most one change applies, so exchanged tags do not run into each other.
  const rename = changes.renames.find(matches);
  if (rename) {
    let changed = false;
    tagFields.forEach(([owner, field]) => {
      if (!sameToken(owner?.[field], rename.oldDisplayTokens)) return;
      owner[field] = rename.replacement;
      changed = true;
    });
    return changed;
  }
  const deletion = changes.deletions.find(matches);
  if (!deletion) return false;
  delete holder.circuitId;
  holder.referenceStatus = 'orphaned';
  holder.orphanedCircuitId = deletion.id;
  return true;
}

function updateOneLine(oneLine, collection, changes, findRename) {
  const renamesById = new Map(changes.renames.map(rename => [token(rename.id), rename]));
  const next = clone(oneLine && typeof oneLine === 'object' ? oneLine : { activeSheet: 0, sheets: [] });
  let changed = false;
  (Array.isArray(next.sheets) ? next.sheets : []).forEach(sheet => {
    (Array.isArray(sheet.components) ? sheet.components : []).forEach(component => {
      // Deletions go first: a renamed record can take a deleted record's tag.
      let detached = false;
      changes.deletions.forEach(deletion => {
        if (detachDeletedComponent(component, collection, deletion)) detached = true;
      });
      if (detached || updateComponentForRename(component, collection, renamesById, findRename)) changed = true;
    });
    if (collection !== 'cables') return;
    (Array.isArray(sheet.components) ? sheet.components : []).forEach(component => {
      if (component?.type === 'cable') {
        // An untagged symbol is known in the schedule by its label.
        const fields = component.cable?.tag ? [[component.cable, 'tag'], [component, 'label']] : [[component, 'label']];
        if (updateDrawnCable(component, fields, changes)) changed = true;
      }
      (Array.isArray(component?.connections) ? component.connections : []).forEach(wire => {
        if (!wire?.cable?.tag && !wire?.circuitId) return;
        if (updateDrawnCable(wire, [[wire.cable, 'tag'], [wire, 'cable_tag'], [wire, 'cableRef']], changes)) changed = true;
      });
    });
    (Array.isArray(sheet.connections) ? sheet.connections : []).forEach(connection => {
      let detached = false;
      changes.deletions.forEach(deletion => {
        const linked = token(connection.circuitId) === token(deletion.id)
          || sameToken(connection.cable?.tag, deletion.oldTokens)
          || sameToken(connection.cable_tag, deletion.oldTokens);
        if (!linked) return;
        delete connection.circuitId;
        connection.referenceStatus = 'orphaned';
        connection.orphanedCircuitId = deletion.id;
        detached = true;
      });
      if (detached) {
        changed = true;
        return;
      }
      const rename = renamesById.get(token(connection.circuitId))
        || findRename(connection.cable?.tag, connection.circuitId)
        || findRename(connection.cable_tag, connection.circuitId);
      if (!rename) return;
      if (connection.cable?.tag && sameToken(connection.cable.tag, rename.oldDisplayTokens)) {
        connection.cable.tag = rename.replacement;
        changed = true;
      }
      if (sameToken(connection.cable_tag, rename.oldDisplayTokens)) {
        connection.cable_tag = rename.replacement;
        changed = true;
      }
    });
  });
  return { changed, value: next };
}

/**
 * A symbol holds copies of its row's voltage, and Load Flow reads one of them (`baseKV`). They follow a voltage that
 * was changed in the row, or the study would go on with the old one.
 */
function followRowVoltages(oneLine, collection, previousRecords, nextRecords) {
  const link = COMPONENT_LINK_KEYS[collection];
  const before = new Map((Array.isArray(previousRecords) ? previousRecords : []).map(record => [token(record?.id), record]));
  const edits = (Array.isArray(nextRecords) ? nextRecords : []).flatMap(record => {
    const previous = token(record?.id) && before.get(token(record.id));
    return previous && text(previous.voltage) && text(previous.voltage) !== text(record.voltage) ? [{ id: token(record.id), names: recordTokens(previous), from: previous.voltage, to: record.voltage }] : [];
  });
  if (!edits.length || !Array.isArray(oneLine?.sheets)) return { changed: false, value: oneLine };
  let changed = false;
  const sheets = oneLine.sheets.map(sheet => (!Array.isArray(sheet?.components) ? sheet : { ...sheet, components: sheet.components.map(component => {
    const edit = edits.find(item => (component?.entityId ? token(component.entityId) === item.id
      : [component?.scheduleLinks?.[link.scheduleKey], component?.[link.directKey], component?.ref, component?.tag].some(name => sameToken(name, item.names))));
    const next = edit ? withRowVoltage(component, edit.from, edit.to) : component;
    if (next !== component) changed = true;
    return next;
  }) }));
  return { changed, value: changed ? { ...oneLine, sheets } : oneLine };
}

export function propagateProjectEntityLifecycle({
  collection,
  previousRecords = [],
  nextRecords = [],
  loads = [],
  cables = [],
  oneLine = { activeSheet: 0, sheets: [] }
} = {}) {
  const changes = collectionChanges(previousRecords, nextRecords);
  const findRename = renameFinder(previousRecords, changes.renames);
  const nextLoads = clone(Array.isArray(loads) ? loads : []);
  const nextCables = clone(Array.isArray(cables) ? cables : []);
  let loadsChanged = false;
  let cablesChanged = false;

  if (collection === 'equipment' || collection === 'panels') {
    nextLoads.forEach(load => {
      if (renameMatchingFields(load, LOAD_REFERENCE_FIELDS, findRename)) loadsChanged = true;
      // The load row of the same item, linked by id and shown under the same tag, is that item.
      const own = collection === 'equipment' && stableId({ id: load?.equipmentId })
        ? changes.renames.find(rename => token(rename.id) === token(load.equipmentId) && sameToken(load.tag, rename.oldDisplayTokens))
        : null;
      if (own) { load.tag = own.replacement; loadsChanged = true; }
    });
  }
  if (ENTITY_COLLECTIONS.has(collection)) {
    nextCables.forEach(cable => {
      if (renameMatchingFields(cable, CABLE_SOURCE_FIELDS, findRename, cable?.sourceEquipmentId)) cablesChanged = true;
      if (renameMatchingFields(cable, CABLE_TARGET_FIELDS, findRename, cable?.targetEquipmentId)) cablesChanged = true;
    });
  }
  let diagram = updateOneLine(oneLine, collection, changes, findRename);
  const loadChanges = collection === 'equipment' ? collectionChanges(loads, nextLoads) : null;
  if (loadChanges?.renames.length) {
    const followed = updateOneLine(diagram.value, 'loads', loadChanges, renameFinder(loads, loadChanges.renames));
    diagram = { changed: diagram.changed || followed.changed, value: followed.value };
  }
  if (collection === 'equipment' || collection === 'panels') {
    const followed = followRowVoltages(diagram.value, collection, previousRecords, nextRecords);
    diagram = { changed: diagram.changed || followed.changed, value: followed.value };
  }
  return {
    changes,
    loads: { changed: loadsChanged, value: nextLoads },
    cables: { changed: cablesChanged, value: nextCables },
    oneLine: diagram
  };
}

/**
 * Follow a cable end that was moved to other equipment. The older field names
 * of that end take the new tag, and the stored link to the previous equipment
 * is dropped unless that record goes by the new tag as well, so the cable is no
 * longer listed as a feeder of the equipment it left. The link to the new
 * equipment is made from its tag when the cables are stored.
 *
 * @param {object[]} previousCables the stored cables
 * @param {object[]} nextCables the cables about to be stored
 * @param {{equipment?: object[], panels?: object[], loads?: object[]}} [entities]
 * @returns {object[]}
 */
export function relinkMovedCableEnds(previousCables, nextCables, { equipment = [], panels = [], loads = [] } = {}) {
  if (!Array.isArray(nextCables)) return nextCables;
  const previousById = new Map((Array.isArray(previousCables) ? previousCables : [])
    .filter(cable => stableId(cable)).map(cable => [token(cable.id), cable]));
  const entityById = new Map([equipment, panels, loads]
    .flatMap(records => (Array.isArray(records) ? records : []))
    .filter(record => stableId(record)).map(record => [token(record.id), record]));
  return nextCables.map(cable => {
    const previous = previousById.get(token(cable?.id));
    if (!previous) return cable;
    let next = cable;
    CABLE_ENDS.forEach(({ tags, link }) => {
      const shown = tags.find(field => text(cable[field]) || text(previous[field]));
      const before = tags.map(field => token(previous[field])).find(Boolean) || '';
      const after = shown ? token(cable[shown]) : '';
      if (after === before) return;
      if (next === cable) next = { ...cable };
      tags.forEach(field => {
        if (field !== shown && before && token(next[field]) === before) next[field] = cable[shown] ?? '';
      });
      if (!text(next[link]) || token(next[link]) !== token(previous[link])) return;
      const linked = entityById.get(token(next[link]));
      if (!linked || !recordTokens(linked).has(after)) delete next[link];
    });
    return next;
  });
}

function identitySet(records = []) {
  const values = new Set();
  (Array.isArray(records) ? records : []).forEach(record => {
    recordTokens(record).forEach(value => values.add(value));
  });
  return values;
}

function pushIssue(issues, issue) {
  const key = `${issue.code}:${issue.collection}:${issue.recordId}:${issue.field}:${token(issue.value)}`;
  if (issues.some(existing => existing.key === key)) return;
  issues.push({ key, severity: 'warning', ...issue });
}

function dependencyRoute(collection, recordId = '') {
  if (collection === 'loads') return 'loadlist.html';
  if (collection === 'cables') return 'cableschedule.html';
  if (collection === 'oneLine') {
    const query = new URLSearchParams({ probe: recordId });
    return `oneline.html?${query.toString()}`;
  }
  return 'workflowdashboard.html';
}

function pushDependency(dependencies, dependency) {
  const key = `${dependency.collection}:${dependency.recordId}:${dependency.field}:${token(dependency.deletedRecordId)}`;
  if (dependencies.some(existing => existing.key === key)) return;
  dependencies.push({
    key,
    href: dependencyRoute(dependency.collection, dependency.recordId),
    ...dependency
  });
}

const RACEWAY_USES = {
  raceway_ids: 'its assignment to',
  manual_path: 'a manual path through',
  route_segments: 'a saved route through'
};

/** Cables that use the raceways about to be deleted. `records` are raceway names. */
function racewayDeletionImpact({ records, cables, trays, conduits, ductbanks }) {
  const dependencies = [];
  const allNames = listRacewayNames({ trays, conduits, ductbanks });
  (Array.isArray(cables) ? cables : []).forEach((cable, index) => {
    const recordId = displayIdentity(cable) || `cable-${index + 1}`;
    // A ductbank is deleted with its conduits: name the cable once, by the conduit it uses.
    const uses = cableRacewayUses(cable, records, allNames);
    const listed = uses.some(use => use.name.kind !== 'ductbank') ? uses.filter(use => use.name.kind !== 'ductbank') : uses;
    listed.forEach(({ name, field }) => pushDependency(dependencies, {
      collection: 'cables',
      recordId,
      field,
      deletedRecordId: racewayLabel(name),
      deletedLabel: racewayLabel(name),
      message: `Cable ${recordId} will keep ${RACEWAY_USES[field]} ${racewayLabel(name)} until you change it.`
    }));
  });
  return {
    collection: 'raceways',
    records: records.map(name => ({ id: racewayLabel(name), label: racewayLabel(name) })),
    dependencies,
    counts: { total: dependencies.length, loads: 0, cables: dependencies.length, oneLine: 0 }
  };
}

export function getProjectEntityDeletionImpact({
  collection,
  records = [],
  loads = [],
  cables = [],
  trays = [],
  conduits = [],
  ductbanks = [],
  oneLine = { activeSheet: 0, sheets: [] }
} = {}) {
  if (collection === 'raceways') return racewayDeletionImpact({ records, cables, trays, conduits, ductbanks });
  const selected = (Array.isArray(records) ? records : [])
    .filter(record => record && typeof record === 'object')
    .map(record => ({
      id: stableId(record),
      label: displayIdentity(record) || stableId(record) || 'Unnamed record',
      tokens: recordTokens(record)
    }));
  const dependencies = [];

  selected.forEach(deletion => {
    if (collection === 'equipment' || collection === 'panels') {
      (Array.isArray(loads) ? loads : []).forEach((load, index) => {
        const linkedById = collection === 'equipment'
          ? token(load?.equipmentId) === token(deletion.id)
          : token(load?.panelId) === token(deletion.id);
        const linkedByValue = LOAD_REFERENCE_FIELDS.some(field => sameToken(load?.[field], deletion.tokens));
        if (!linkedById && !linkedByValue) return;
        const recordId = displayIdentity(load) || `load-${index + 1}`;
        pushDependency(dependencies, {
          collection: 'loads',
          recordId,
          field: linkedById ? (collection === 'equipment' ? 'equipmentId' : 'panelId') : 'source',
          deletedRecordId: deletion.id,
          deletedLabel: deletion.label,
          message: `Load ${recordId} will retain a reference to ${deletion.label} for explicit relinking.`
        });
      });
    }

    if (ENTITY_COLLECTIONS.has(collection)) {
      (Array.isArray(cables) ? cables : []).forEach((cable, index) => {
        const linkedById = ['sourceEquipmentId', 'targetEquipmentId']
          .some(field => token(cable?.[field]) === token(deletion.id));
        const linkedByValue = CABLE_REFERENCE_FIELDS.some(field => sameToken(cable?.[field], deletion.tokens));
        if (!linkedById && !linkedByValue) return;
        const recordId = displayIdentity(cable) || `cable-${index + 1}`;
        pushDependency(dependencies, {
          collection: 'cables',
          recordId,
          field: linkedById ? 'endpointId' : 'endpoint',
          deletedRecordId: deletion.id,
          deletedLabel: deletion.label,
          message: `Cable ${recordId} will retain an endpoint reference to ${deletion.label} for explicit relinking.`
        });
      });
    }

    (Array.isArray(oneLine?.sheets) ? oneLine.sheets : []).forEach((sheet, sheetIndex) => {
      if (collection === 'cables') {
        (Array.isArray(sheet.connections) ? sheet.connections : []).forEach((connection, connectionIndex) => {
          const linked = token(connection?.circuitId) === token(deletion.id)
            || sameToken(connection?.cable?.tag, deletion.tokens)
            || sameToken(connection?.cable_tag, deletion.tokens);
          if (!linked) return;
          const recordId = text(connection?.id || connection?.tag) || `sheet-${sheetIndex + 1}-connection-${connectionIndex + 1}`;
          pushDependency(dependencies, {
            collection: 'oneLine',
            recordId,
            field: 'circuitId',
            deletedRecordId: deletion.id,
            deletedLabel: deletion.label,
            message: `One-Line connection ${recordId} will be detached from cable ${deletion.label}.`
          });
        });
        return;
      }
      const link = COMPONENT_LINK_KEYS[collection];
      if (!link) return;
      (Array.isArray(sheet.components) ? sheet.components : []).forEach((component, componentIndex) => {
        const linked = token(component?.entityId) === token(deletion.id)
          || sameToken(component?.scheduleLinks?.[link.scheduleKey], deletion.tokens)
          || sameToken(component?.[link.directKey], deletion.tokens)
          || ['tag', 'label', 'ref'].some(field => sameToken(component?.[field], deletion.tokens));
        if (!linked) return;
        const recordId = text(component?.id || component?.label) || `sheet-${sheetIndex + 1}-component-${componentIndex + 1}`;
        pushDependency(dependencies, {
          collection: 'oneLine',
          recordId,
          field: 'entityId',
          deletedRecordId: deletion.id,
          deletedLabel: deletion.label,
          message: `One-Line component ${recordId} will be detached from ${deletion.label}.`
        });
      });
    });
  });

  const counts = dependencies.reduce((summary, dependency) => {
    summary[dependency.collection] = (summary[dependency.collection] || 0) + 1;
    summary.total += 1;
    return summary;
  }, { total: 0, loads: 0, cables: 0, oneLine: 0 });
  return { collection, records: selected, dependencies, counts };
}

export function getProjectReferenceDiagnostics({ equipment = [], panels = [], loads = [], cables = [], trays = [], conduits = [], ductbanks = [], oneLine = {} } = {}) {
  const issues = [];
  const equipmentIds = identitySet(equipment);
  const panelIds = identitySet(panels);
  const entityIds = new Set([...equipmentIds, ...panelIds, ...identitySet(loads)]);
  const cableIds = identitySet(cables);

  (Array.isArray(loads) ? loads : []).forEach((load, index) => {
    const recordId = displayIdentity(load) || `load-${index + 1}`;
    if (text(load.equipmentId) && !equipmentIds.has(token(load.equipmentId))) {
      pushIssue(issues, { code: 'orphan-load-equipment', collection: 'loads', recordId, field: 'equipmentId', value: load.equipmentId, href: dependencyRoute('loads', recordId), actionLabel: 'Review Load List', message: `Load ${recordId} references missing equipment ${load.equipmentId}.` });
    }
    if (text(load.panelId) && !panelIds.has(token(load.panelId))) {
      pushIssue(issues, { code: 'orphan-load-panel', collection: 'loads', recordId, field: 'panelId', value: load.panelId, href: dependencyRoute('loads', recordId), actionLabel: 'Review Load List', message: `Load ${recordId} references missing panel ${load.panelId}.` });
    }
  });
  (Array.isArray(cables) ? cables : []).forEach((cable, index) => {
    const recordId = displayIdentity(cable) || `cable-${index + 1}`;
    ['sourceEquipmentId', 'targetEquipmentId'].forEach(field => {
      if (!text(cable[field]) || entityIds.has(token(cable[field]))) return;
      pushIssue(issues, { code: 'orphan-cable-endpoint', collection: 'cables', recordId, field, value: cable[field], href: dependencyRoute('cables', recordId), actionLabel: 'Review Cable Schedule', message: `Cable ${recordId} references missing endpoint ${cable[field]}.` });
    });
  });
  // Assignments made on the schedule; a route preference is free text.
  const assignments = (Array.isArray(cables) ? cables : []).map((cable, index) => ({
    tag: displayIdentity(cable) || `cable-${index + 1}`,
    raceway_ids: cable?.raceway_ids ?? cable?.racewayIds ?? cable?.raceway_id
  }));
  findMissingRacewayAssignments({ cables: assignments, trays, conduits, ductbanks }).forEach(({ cable, raceway }) => {
    pushIssue(issues, { code: 'orphan-cable-raceway', collection: 'cables', recordId: cable, field: 'raceway_ids', value: raceway, href: dependencyRoute('cables', cable), actionLabel: 'Review Cable Schedule', message: `Cable ${cable} is assigned to ${raceway}, which is not on the Raceway Schedule.` });
  });
  (Array.isArray(oneLine?.sheets) ? oneLine.sheets : []).forEach((sheet, sheetIndex) => {
    (Array.isArray(sheet.components) ? sheet.components : []).forEach((component, componentIndex) => {
      const recordId = text(component.id || component.label) || `sheet-${sheetIndex + 1}-component-${componentIndex + 1}`;
      const missing = text(component.orphanedEntityId)
        || (text(component.entityId) && !entityIds.has(token(component.entityId)) ? component.entityId : '');
      if (missing) pushIssue(issues, { code: 'orphan-oneline-entity', collection: 'oneLine', recordId, field: 'entityId', value: missing, href: dependencyRoute('oneLine', recordId), actionLabel: 'Review One-Line', message: `One-Line component ${recordId} references missing project entity ${missing}.` });
    });
    (Array.isArray(sheet.connections) ? sheet.connections : []).forEach((connection, connectionIndex) => {
      const recordId = text(connection.id || connection.tag) || `sheet-${sheetIndex + 1}-connection-${connectionIndex + 1}`;
      const missing = text(connection.orphanedCircuitId)
        || (text(connection.circuitId) && !cableIds.has(token(connection.circuitId)) ? connection.circuitId : '');
      if (missing) pushIssue(issues, { code: 'orphan-oneline-circuit', collection: 'oneLine', recordId, field: 'circuitId', value: missing, href: dependencyRoute('oneLine', recordId), actionLabel: 'Review One-Line', message: `One-Line connection ${recordId} references missing cable ${missing}.` });
    });
  });
  return issues;
}
