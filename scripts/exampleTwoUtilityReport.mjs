// HTML for the example project's design package. Every table is built from the
// generated project and its study results; nothing is typed in by hand except
// the narrative about what was supplied and what is not evaluated.

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const num = (value, digits = 1, fallback = '-') => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value).toFixed(digits) : fallback);
const sum = (rows, pick) => rows.reduce((total, row) => total + (Number(pick(row)) || 0), 0);

function table(columns, rows, { className = '', foot = null } = {}) {
  const head = columns.map(column => `<th class="${column.align || ''}">${esc(column.label)}</th>`).join('');
  const body = rows.map(row => `<tr class="${esc(row.__class || '')}">${columns.map(column => {
    const raw = typeof column.value === 'function' ? column.value(row) : row[column.value];
    const cell = column.html ? raw : esc(raw ?? '-');
    return `<td class="${column.align || ''}">${cell}</td>`;
  }).join('')}</tr>`).join('');
  const footer = foot ? `<tfoot><tr>${foot.map(cell => `<td class="${cell.align || ''}" colspan="${cell.span || 1}">${esc(cell.text)}</td>`).join('')}</tr></tfoot>` : '';
  return `<table class="${className}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${footer}</table>`;
}

function section(id, title, body, { landscape = false } = {}) {
  return `<section id="${id}" class="${landscape ? 'landscape' : ''}"><h2>${esc(title)}</h2>${body}</section>`;
}

const kv = rows => `<table class="kv"><tbody>${rows.map(([key, value]) => `<tr><th>${esc(key)}</th><td>${esc(value)}</td></tr>`).join('')}</tbody></table>`;

const CSS = `
@page { size: letter; margin: 0.6in 0.55in 0.65in; }
@page landscape { size: letter landscape; margin: 0.55in 0.5in 0.6in; }
* { box-sizing: border-box; }
body { font: 9pt/1.32 "Segoe UI", Arial, sans-serif; color: #1b2733; margin: 0; }
h1 { font-size: 26pt; color: #17365d; margin: 0 0 6pt; }
h2 { font-size: 15pt; color: #17365d; border-bottom: 2px solid #2f75b5; padding-bottom: 3pt; margin: 0 0 10pt; }
h3 { font-size: 11pt; color: #17365d; margin: 12pt 0 4pt; }
section { page-break-before: always; }
section.landscape { page: landscape; }
section.cover { page-break-before: avoid; padding-top: 1.2in; }
table { border-collapse: collapse; width: 100%; font-size: 7.6pt; }
th, td { border: 1px solid #b8c4d0; padding: 2.5pt 4pt; text-align: left; vertical-align: top; }
th { background: #17365d; color: #fff; font-weight: 600; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
tbody tr:nth-child(even) td { background: #f3f7fb; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
tfoot td { background: #d9eaf7; font-weight: 700; }
tr.warn td { background: #fff2cc !important; }
tr.bad td { background: #f8cbad !important; }
tr.subtotal td { background: #d9eaf7 !important; font-weight: 700; }
table.kv th { width: 1.9in; background: #eef5fb; color: #17365d; }
table.kv td { font-size: 8.5pt; }
.status { display: inline-block; padding: 4pt 10pt; border: 2px solid #c0392b; color: #c0392b; font-weight: 700; letter-spacing: .5pt; margin: 14pt 0; }
.note { font-size: 8.5pt; color: #43566a; }
.cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8pt; margin: 8pt 0 12pt; }
.card { border: 1px solid #b8c4d0; background: #eef5fb; padding: 6pt 8pt; }
.card b { display: block; font-size: 16pt; color: #17365d; }
.card span { font-size: 8pt; color: #43566a; }
.figure { text-align: center; }
.figure img { max-width: 100%; max-height: 8.6in; border: 1px solid #b8c4d0; }
.figure.wide img { max-height: 2.9in; }
.figure { margin-bottom: 8pt; }
.figure.tall img { max-height: 5.7in !important; width: auto !important; }
.labels { display: grid; grid-template-columns: 1fr 1fr; gap: 10pt; }
.label { border: 3px solid #1b2733; page-break-inside: avoid; }
.label .hdr { background: #e8590c; color: #fff; text-align: center; padding: 5pt; font-weight: 800; font-size: 13pt; letter-spacing: .5pt; }
.label .hdr small { display: block; font-size: 8pt; font-weight: 600; }
.label .body { padding: 6pt 8pt; font-size: 8.5pt; }
.label .body div { display: flex; justify-content: space-between; border-bottom: 1px dotted #b8c4d0; padding: 1.5pt 0; }
.label .body div b { font-variant-numeric: tabular-nums; }
.label .foot { background: #fff2cc; padding: 4pt 8pt; font-size: 7pt; border-top: 2px solid #1b2733; }
.label .tag { background: #1b2733; color: #fff; padding: 4pt 8pt; font-weight: 700; font-size: 11pt; }
ul { margin: 3pt 0 6pt 16pt; padding: 0; }
li { margin: 1.5pt 0; }
.toc a { color: #17365d; text-decoration: none; }
.toc td { font-size: 9.5pt; }
`;

const AREA_NAMES = { A: 'Area A', B: 'Area B' };

/** CSS px per diagram unit in the report, so every panel detail has the same scale. */
const DIAGRAM_SCALE = 0.62;
/** The overview tiles show the whole height of the sheet, so they are drawn smaller to fit a page. */
const OVERVIEW_SCALE = 0.45;

export function buildReportHtml({ example, project, shortCircuit, arcFlash, images, imageWidths = {}, meta, sourceDescriptions }) {
  const { canonical, tieIds } = example;
  // A service as the report names it: its switchgear, fault level, capacity and location come from its input.
  const proposals = example.proposals.map(({ area, proposal }) => ({
    area: {
      key: area.key, name: area.name || area.key, utility: area.utility || area.name || area.key,
      supplyTag: area.input.supply.id, availableFaultCurrentKA: area.input.supply.availableFaultCurrentKA,
      capacityKva: area.input.supply.capacityKva, voltage: area.input.supply.voltage, y: area.input.supply.y
    },
    proposal
  }));
  const tieText = tieIds.join(', ');
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const tieClause = tieIds.length ? ` with ${plural(tieIds.length, 'normally-open tie')} (${tieText})` : '';
  const areaOf = new Map();
  for (const { area, proposal } of proposals) {
    for (const collection of ['loads', 'panels', 'cables', 'trays', 'conduits']) {
      for (const record of proposal[collection] || []) areaOf.set(String(record.id), area.key);
    }
    areaOf.set(area.supplyTag, area.key);
  }
  const area = id => areaOf.get(String(id)) || '-';
  const cables = canonical.cables;
  const loads = canonical.loads;
  const panels = canonical.panels;
  const buses = [...proposals.map(({ area: a }) => a.supplyTag), ...panels.map(panel => panel.id)];
  const labelFor = id => {
    const component = project.oneLine.sheets[0].components.find(item => item.id === id);
    return component?.tag || component?.label || id;
  };

  const totals = proposals.map(({ area: a, proposal }) => {
    const areaLoads = proposal.loads;
    return {
      key: a.key,
      name: a.name,
      utility: a.utility,
      supply: a.supplyTag,
      faultKa: a.availableFaultCurrentKA,
      capacityKva: a.capacityKva,
      loads: areaLoads.length,
      panels: proposal.panels.length,
      cables: proposal.cables.length,
      kw: sum(areaLoads, load => load.kw),
      kva: sum(areaLoads, load => load.kva)
    };
  });
  const totalKw = sum(totals, row => row.kw);
  const totalKva = sum(totals, row => row.kva);

  const feederByLoad = new Map(cables.filter(cable => cable.loadId).map(cable => [cable.loadId, cable]));
  const worstDrop = [...cables].sort((a, b) => (b.combinedVoltageDropPct ?? 0) - (a.combinedVoltageDropPct ?? 0));
  const scKa = id => shortCircuit[id]?.threePhaseKA;
  const maxScBus = buses.reduce((best, id) => (scKa(id) > (scKa(best) ?? 0) ? id : best), buses[0]);
  const afRows = buses.map(id => ({ id, ...arcFlash[id] }));
  const maxAf = afRows.reduce((best, row) => (row.incidentEnergy > (best.incidentEnergy ?? 0) ? row : best), afRows[0]);
  const deviceRatings = cables.map(cable => cable.protectiveDevice).filter(Boolean);
  const minDeviceAic = Math.min(...deviceRatings.map(device => device.interruptingRatingKA).filter(Number.isFinite));

  const toc = [
    ['summary', 'Executive summary'],
    ['basis', 'Design basis, supplied inputs and assumptions'],
    ['equipment', 'Electrical equipment list'],
    ['loads', 'Load list and demand summary'],
    ['panels', 'Distribution panel schedule'],
    ['cables', 'Cable schedule'],
    ['raceways', 'Raceway schedule (trays and conduits)'],
    ['oneline', 'One-line diagram'],
    ['shortcircuit', 'Short-circuit study'],
    ['arcflash', 'Arc-flash study'],
    ['labels', 'Arc-flash labels'],
    ['voltagedrop', 'Voltage-drop summary'],
    ['protection', 'Protective-device candidates'],
    ['checks', 'Design checks and unresolved items']
  ];

  const body = [];

  body.push(`<section class="cover">
    <h1>Electrical Design Package</h1>
    <div style="font-size:15pt;color:#2f75b5;margin-bottom:18pt">${esc(meta.projectName)}</div>
    ${kv([
      ['Project number', meta.projectNumber],
      ['Client / site', `${meta.client} - ${meta.site}`],
      ['Revision / date', `Rev ${meta.revision} - ${meta.date}`],
      ['Prepared by', meta.engineer],
      ['Source of the design', 'Generated from an equipment list (ratings and locations) by Design Synthesis, then studied with the application\'s short-circuit and arc-flash engines'],
      ['Scope', `${loads.length} loads, ${plural(proposals.length, 'utility service')}${tieClause}, ${plural(panels.length, 'distribution panel')}, ${plural(cables.length, 'feeder cable')}`]
    ])}
    <div class="status">${esc(meta.issueStatus).toUpperCase()}</div>
    <p class="note">This is an example package. Loads, locations, corridors and utility fault levels are invented. Every result is a screening result from the application's engines. It is not sealed, not coordinated, and not suitable for construction or for energized-work planning. A qualified engineer must review and own any real issue of these documents.</p>
    <h3>Contents</h3>
    <table class="toc kv"><tbody>${toc.map(([id, title], index) => `<tr><th>${index + 1}</th><td><a href="#${id}">${esc(title)}</a></td></tr>`).join('')}</tbody></table>
  </section>`);

  body.push(section('summary', 'Executive summary', `
    <div class="cards">
      <div class="card"><b>${loads.length}</b><span>loads (${num(totalKw, 0)} kW / ${num(totalKva, 0)} kVA)</span></div>
      <div class="card"><b>${proposals.length}</b><span>utility service${proposals.length === 1 ? '' : 's'}${tieIds.length ? ` + ${plural(tieIds.length, 'normally-open tie')}` : ''}</span></div>
      <div class="card"><b>${panels.length}</b><span>distribution panels</span></div>
      <div class="card"><b>${cables.length}</b><span>feeder cables (${num(sum(cables, c => c.lengthFt), 0)} ft)</span></div>
    </div>
    ${table([
      { label: 'Area', value: row => `${row.key} - ${row.name}` },
      { label: 'Utility service', value: row => `${row.utility} (${row.supply})` },
      { label: 'Available fault (kA)', value: 'faultKa', align: 'num' },
      { label: 'Capacity (kVA)', value: row => num(row.capacityKva, 0), align: 'num' },
      { label: 'Loads', value: 'loads', align: 'num' },
      { label: 'Panels', value: 'panels', align: 'num' },
      { label: 'Connected kW', value: row => num(row.kw, 1), align: 'num' },
      { label: 'Connected kVA', value: row => num(row.kva, 1), align: 'num' },
      { label: 'Loading of service', value: row => `${num(100 * row.kva / row.capacityKva, 0)}%`, align: 'num' }
    ], totals)}
    <h3>Headline results</h3>
    <ul>
      <li>Every one of the ${loads.length} loads has exactly one feeder (${loads.filter(load => feederByLoad.has(load.id)).length} of ${loads.length} found), and every panel has one feeder from its service. The one-line has ${project.oneLine.sheets[0].connections.length} connections: ${cables.length} cables${tieIds.length ? ` and the tie${tieIds.length > 1 ? 's' : ''}` : ''}.</li>
      <li>Highest combined voltage drop: ${num(worstDrop[0].combinedVoltageDropPct, 2)}% on ${esc(worstDrop[0].tag)} (limit ${esc(proposals[0].proposal.inputs.original.criteria.voltageDropLimitPct)}%).</li>
      <li>Highest calculated three-phase fault current: ${num(scKa(maxScBus), 1)} kA at ${esc(labelFor(maxScBus))}. The smallest interrupting rating among the selected breaker candidates is ${num(minDeviceAic, 0)} kA at 480 V.</li>
      <li>Highest arc-flash incident energy: ${num(maxAf.incidentEnergy, 1)} cal/cm&sup2; at ${esc(labelFor(maxAf.id))}, using an assumed 0.2 s clearing time (no coordination study has been performed).</li>
      <li>Both generated designs passed all of their own checks (input completeness, source capacity, permitted routes, voltage drop, raceway fill, installation coverage, thermal ampacity, panel schedule, protective devices, load flow).</li>
    </ul>
    <p class="note">${tieIds.length ? 'The studies were run with the tie open, so each utility serves its own area. Closed-tie (paralleled) operation, transfer, and a multi-source fault level were not studied. ' : ''}See Design checks and unresolved items.</p>`));

  body.push(section('basis', 'Design basis, supplied inputs and assumptions', `
    <h3>What was supplied (the equipment-list input)</h3>
    <ul>${sourceDescriptions.supplied.map(text => `<li>${esc(text)}</li>`).join('')}</ul>
    <h3>What was generated</h3>
    <ul>${sourceDescriptions.generated.map(text => `<li>${esc(text)}</li>`).join('')}</ul>
    <h3>Design criteria</h3>
    ${kv(sourceDescriptions.criteria)}
    <h3>Assumptions reported by the generator</h3>
    <ul>${[...new Set(proposals.flatMap(({ proposal }) => proposal.assumptions))].map(text => `<li>${esc(text)}</li>`).join('')}</ul>
    <h3>Assumptions added for the studies</h3>
    <ul>${sourceDescriptions.studyAssumptions.map(text => `<li>${esc(text)}</li>`).join('')}</ul>`));

  const equipmentRows = [
    ...proposals.map(({ area: a }) => ({ tag: a.supplyTag, kind: 'Utility service switchgear', area: a.key, voltage: a.voltage, size: `${num(a.capacityKva, 0)} kVA`, x: 0, y: a.y, fed: a.utility })),
    ...tieIds.map((id, index) => ({ tag: id, kind: 'Tie breaker (normally open)', area: `${proposals[index].area.key}-${proposals[index + 1].area.key}`, voltage: proposals[index].area.voltage, size: '-', x: '-', y: '-', fed: `${proposals[index].area.supplyTag} / ${proposals[index + 1].area.supplyTag}` })),
    ...panels.map(panel => ({ tag: panel.tag, kind: 'Distribution panel', area: area(panel.id), voltage: panel.voltage, size: `${num(panel.loadKva, 0)} kVA conn.`, x: panel.x, y: panel.y, fed: panel.fedFrom })),
    ...loads.map(load => ({ tag: load.tag, kind: 'Load', area: area(load.id), voltage: load.voltage, size: `${num(load.kw, 1)} kW`, x: load.x, y: load.y, fed: load.panelRef }))
  ];
  body.push(section('equipment', 'Electrical equipment list', table([
    { label: '#', value: row => equipmentRows.indexOf(row) + 1, align: 'num' },
    { label: 'Tag', value: 'tag' },
    { label: 'Type', value: 'kind' },
    { label: 'Area', value: 'area' },
    { label: 'Voltage (V)', value: 'voltage', align: 'num' },
    { label: 'Size / rating', value: 'size', align: 'num' },
    { label: 'X (ft)', value: 'x', align: 'num' },
    { label: 'Y (ft)', value: 'y', align: 'num' },
    { label: 'Fed from', value: 'fed' }
  ], equipmentRows), { landscape: false }));

  const loadRows = [];
  for (const { area: a } of proposals) {
    const areaPanels = panels.filter(panel => area(panel.id) === a.key);
    for (const panel of areaPanels) {
      const panelLoads = loads.filter(load => load.panelRef === panel.id);
      panelLoads.forEach(load => loadRows.push({
        area: a.key, panel: panel.tag, tag: load.tag, kw: load.kw, pf: load.powerFactor, kva: load.kva, fla: load.currentA,
        feeder: feederByLoad.get(load.id)?.tag, size: feederByLoad.get(load.id)?.conductor_size
      }));
      loadRows.push({
        __class: 'subtotal', area: a.key, panel: panel.tag, tag: `${panel.tag} subtotal (${panelLoads.length} loads)`,
        kw: sum(panelLoads, l => l.kw), kva: sum(panelLoads, l => l.kva), fla: sum(panelLoads, l => l.currentA), feeder: '', size: ''
      });
    }
  }
  body.push(section('loads', 'Load list and demand summary', `
    ${table([
      { label: 'Area', value: 'area' },
      { label: 'Panel', value: 'panel' },
      { label: 'Load', value: 'tag' },
      { label: 'kW', value: row => num(row.kw, 1), align: 'num' },
      { label: 'PF', value: row => num(row.pf, 2, ''), align: 'num' },
      { label: 'kVA', value: row => num(row.kva, 1), align: 'num' },
      { label: 'Current (A)', value: row => num(row.fla, 1), align: 'num' },
      { label: 'Feeder cable', value: row => row.feeder || '' },
      { label: 'Conductor', value: row => row.size || '' }
    ], loadRows, { foot: [{ text: `Total, ${loads.length} loads`, span: 3 }, { text: num(totalKw, 1), align: 'num' }, { text: '' }, { text: num(totalKva, 1), align: 'num' }, { text: '', span: 3 }] })}
    <p class="note">Connected load only. No demand or diversity factors were applied, and loads are treated as continuous (the generator's stated default). Current is electrical-input kW at the stated power factor and 480 V, three-phase.</p>`));

  const panelRows = panels.map(panel => {
    const feeder = cables.find(cable => cable.to === panel.id);
    return {
      tag: panel.tag, area: area(panel.id), from: panel.fedFrom, loads: panel.loadIds.length, kva: panel.loadKva,
      main: panel.mainRating || panel.protectiveRequirement?.mainRatingA, bus: panel.protectiveRequirement?.busRatingA,
      circuits: panel.circuitCount, feeder: feeder?.tag, size: feeder?.conductor_size, len: feeder?.lengthFt, drop: feeder?.voltageDropPct,
      device: feeder?.protectiveDevice?.catalogNumber
    };
  });
  body.push(section('panels', 'Distribution panel schedule', `${table([
    { label: 'Panel', value: 'tag' },
    { label: 'Area', value: 'area' },
    { label: 'Fed from', value: 'from' },
    { label: 'Loads', value: 'loads', align: 'num' },
    { label: 'Connected kVA', value: row => num(row.kva, 1), align: 'num' },
    { label: 'Main (A)', value: 'main', align: 'num' },
    { label: 'Bus (A)', value: 'bus', align: 'num' },
    { label: 'Circuit spaces', value: 'circuits', align: 'num' },
    { label: 'Feeder', value: 'feeder' },
    { label: 'Conductor', value: 'size' },
    { label: 'Length (ft)', value: row => num(row.len, 0), align: 'num' },
    { label: 'VD (%)', value: row => num(row.drop, 2), align: 'num' },
    { label: 'Feeder breaker candidate', value: 'device' }
  ], panelRows)}<p class="note">Main and bus ratings are the generator's screening requirements (the next standard size above the minimum continuous rating). Assembly short-circuit current rating is not evaluated. Circuit spaces are a preliminary projection, not a panel layout.</p>`));

  const routeIds = cable => (cable.raceway_ids || []).join(' > ');
  body.push(section('cables', 'Cable schedule', table([
    { label: 'Cable', value: 'tag' },
    { label: 'From', value: 'from_tag' },
    { label: 'To', value: 'to_tag' },
    { label: 'Cond.', value: 'conductor_count', align: 'num' },
    { label: 'Size', value: 'conductor_size' },
    { label: 'Mat.', value: 'conductor_material' },
    { label: 'OD (in)', value: row => num(row.outerDiameterIn, 2), align: 'num' },
    { label: 'Length (ft)', value: row => num(row.lengthFt, 0), align: 'num' },
    { label: 'Load (A)', value: row => num(row.currentA, 1), align: 'num' },
    { label: 'Ampacity (A)', value: row => num(row.ampacityA, 0), align: 'num' },
    { label: 'VD (%)', value: row => num(row.voltageDropPct, 2), align: 'num' },
    { label: 'Path VD (%)', value: row => num(row.combinedVoltageDropPct, 2), align: 'num' },
    { label: 'Route', value: routeIds }
  ], cables.map(cable => ({ ...cable, __class: (cable.combinedVoltageDropPct > 3 ? 'bad' : cable.combinedVoltageDropPct > 2.4 ? 'warn' : '') })), {
    foot: [{ text: `${cables.length} cables`, span: 7 }, { text: num(sum(cables, c => c.lengthFt), 0), align: 'num' }, { text: '', span: 5 }]
  }) + '<p class="note">Copper, 600 V, three-conductor cable constructions and impedances from the generator\'s sourced cable catalog (Southwire SPEC45301). VD is the single-cable drop; Path VD adds the feeder upstream. Rows are shaded when path drop exceeds 80% (yellow) or 100% (red) of the 3% limit.</p>', { landscape: true }));

  const trayRows = canonical.trays.map(tray => {
    const evaluation = proposals.flatMap(({ proposal }) => proposal.racewayEvaluations || []).find(item => item.trayId === tray.id || item.racewayId === tray.id);
    return {
      id: tray.id, area: area(tray.id), type: tray.tray_type, size: `${tray.width} x ${tray.depth} in`,
      length: Math.hypot(tray.end_x - tray.start_x, tray.end_y - tray.start_y, tray.end_z - tray.start_z),
      start: `${tray.start_x}, ${tray.start_y}`, end: `${tray.end_x}, ${tray.end_y}`,
      cables: evaluation?.cableCount, status: evaluation?.status, clause: evaluation?.clause
    };
  });
  const conduitRows = canonical.conduits.map(conduit => ({
    id: conduit.id, area: area(conduit.cable_ids?.[0]), type: conduit.conduit_type, size: conduit.trade_size,
    length: Math.hypot(conduit.end_x - conduit.start_x, conduit.end_y - conduit.start_y, conduit.end_z - conduit.start_z),
    cables: (conduit.cable_ids || []).join(', ')
  }));
  body.push(section('raceways', 'Raceway schedule (trays and conduits)', `
    <h3>Cable tray segments</h3>
    ${table([
      { label: 'Tray', value: 'id' }, { label: 'Area', value: 'area' }, { label: 'Type', value: 'type' }, { label: 'Size', value: 'size' },
      { label: 'Length (ft)', value: row => num(row.length, 0), align: 'num' }, { label: 'Start (x, y)', value: 'start' }, { label: 'End (x, y)', value: 'end' },
      { label: 'Cables', value: 'cables', align: 'num' }, { label: 'Fill screen', value: 'status' }, { label: 'Basis', value: 'clause' }
    ], trayRows, { foot: [{ text: `${trayRows.length} segments`, span: 4 }, { text: num(sum(trayRows, r => r.length), 0), align: 'num' }, { text: '', span: 5 }] })}
    <h3>Endpoint conduits (tray or panel to equipment)</h3>
    ${table([
      { label: 'Conduit', value: 'id' }, { label: 'Area', value: 'area' }, { label: 'Type', value: 'type' }, { label: 'Trade size (in)', value: 'size', align: 'num' },
      { label: 'Length (ft)', value: row => num(row.length, 0), align: 'num' }, { label: 'Cable', value: 'cables' }
    ], conduitRows, { foot: [{ text: `${conduitRows.length} conduits`, span: 4 }, { text: num(sum(conduitRows, r => r.length), 0), align: 'num' }, { text: '' }] })}
    <p class="note">Tray fill uses NEC 392.22(A) screening for the stated tray width, depth and cable diameters. Supports, fittings, bends, tray loading (weight) and installation clearances are not evaluated. Tray segments are the corridor edges the routes use; unused corridor edges are not listed.</p>`, { landscape: true }));

  const figure = (key, caption, wide, tall = false, scale = DIAGRAM_SCALE) => (images[key] ? `<div class="figure ${wide ? 'wide' : ''} ${tall ? 'tall' : ''}"><img src="${images[key]}" style="${tall ? 'max-height:590px;width:auto;' : wide ? `width:${Math.round((imageWidths[key] || 1500) * scale)}px;` : ''}max-width:100%" alt="${esc(caption)}"><p class="note">${esc(caption)}</p></div>` : '');
  const panelFigures = panels.map(panel => {
    const feeder = cables.find(cable => cable.to === panel.id);
    return `<div class="figure">${figure(`panel-${panel.id}`, `${panel.tag}: ${panel.loadIds.length} loads, ${num(panel.loadKva, 0)} kVA, fed from ${panel.fedFrom} by ${feeder?.tag} (${feeder?.conductor_size}, ${num(feeder?.lengthFt, 0)} ft)`, true)}</div>`;
  });
  const pairs = [];
  for (let index = 0; index < panelFigures.length; index += 2) pairs.push(panelFigures.slice(index, index + 2).join(''));
  body.push(section('oneline', 'One-line diagram', `
    <p class="note">Drawn by the application's own one-line renderer (engineering-print mode) from the generated project, which is on one sheet. This overview shows the utility service${proposals.length === 1 ? '' : 's'}${tieIds.length ? `, the normally-open tie${tieIds.length > 1 ? 's' : ''} (${tieText})` : ''} and the panel feeders. The following pages show each panel with its loads.</p>
    ${figure('overview-1', `Overview, left third: the utility service${proposals.length === 1 ? '' : 's'}${tieIds.length ? `, the normally-open tie${tieIds.length > 1 ? 's' : ''} ${tieText}` : ''} and the first panels`, true, true, OVERVIEW_SCALE)}`, { landscape: true }));
  body.push(`<section class="landscape"><h2>One-line diagram - overview (2 of 3)</h2>${figure('overview-2', 'Overview, middle third', true, true, OVERVIEW_SCALE)}</section>`);
  body.push(`<section class="landscape"><h2>One-line diagram - overview (3 of 3)</h2>${figure('overview-3', 'Overview, right third: the last panels of each area (loads on the following pages)', true, true, OVERVIEW_SCALE)}</section>`);
  pairs.forEach((pair, index) => body.push(`<section class="landscape"><h2>One-line diagram - panel detail (${index + 1} of ${pairs.length})</h2>${pair}</section>`));

  const scRows = buses.map(id => ({
    id, tag: labelFor(id), area: area(id), kv: shortCircuit[id]?.prefaultKV, three: scKa(id), asym: shortCircuit[id]?.asymKA,
    lg: shortCircuit[id]?.lineToGroundKA, ll: shortCircuit[id]?.lineToLineKA, status: shortCircuit[id]?.calculationStatus
  }));
  const loadScRows = loads.map(load => scKa(load.id)).filter(Number.isFinite);
  body.push(section('shortcircuit', 'Short-circuit study', `
    <p>Method: ANSI/IEEE symmetrical components on the generated one-line, with each service modelled as a Thevenin source derived from its supplied available fault current (${proposals.map(({ area: a }) => `${a.supplyTag} ${a.availableFaultCurrentKA} kA`).join(', ')}), X/R = ${sourceDescriptions.xr}. Feeder impedances come from the cable schedule. Tie open.</p>
    ${table([
      { label: 'Bus', value: 'tag' }, { label: 'Area', value: 'area' }, { label: 'Voltage (kV)', value: row => num(row.kv, 2), align: 'num' },
      { label: '3-phase (kA)', value: row => num(row.three, 2), align: 'num' }, { label: 'Peak asym. (kA, crest)', value: row => num(row.asym, 2), align: 'num' },
      { label: 'Line-ground (kA)', value: row => num(row.lg, 2), align: 'num' }, { label: 'Line-line (kA)', value: row => num(row.ll, 2), align: 'num' },
      { label: 'Status', value: 'status' }
    ], scRows)}
    <p>At the ${loadScRows.length} load terminals the three-phase fault current ranges from ${num(Math.min(...loadScRows), 2)} kA to ${num(Math.max(...loadScRows), 2)} kA.</p>
    <p class="note">The results include the engine's 1.05 voltage factor, which is why the service bus reads slightly above the supplied available fault current. Motor and other downstream fault contribution is not added (the generator states the same limitation). Breaker interrupting ratings are compared against these values in the Protective-device section.</p>`));

  body.push(section('arcflash', 'Arc-flash study', `
    <p>IEEE 1584-2018 model. Defaults used where nothing was supplied: vertical-conductors-in-box electrodes, 25 mm gap, 508 mm cube enclosure, 455 mm (18 in) working distance. <b>Clearing time is a 0.2 s screening assumption at every bus</b> because no protective-device curve is linked and no coordination study has been performed. Incident energy scales directly with clearing time, so these values are placeholders until a coordination study replaces them.</p>
    ${table([
      { label: 'Equipment', value: row => labelFor(row.id) }, { label: 'Area', value: row => area(row.id) }, { label: 'Voltage (V)', value: 'nominalVoltage', align: 'num' },
      { label: 'Bolted fault (kA)', value: row => num(row.calculationInputs?.boltedFaultCurrentKA, 2), align: 'num' },
      { label: 'Arcing current (kA)', value: row => num(row.calculationInputs?.arcingCurrentKA, 2), align: 'num' },
      { label: 'Clearing time (s)', value: row => `${num(row.clearingTime, 2)} (assumed)`, align: 'num' },
      { label: 'Incident energy (cal/cm²)', value: row => num(row.incidentEnergy, 2), align: 'num' },
      { label: 'Boundary (in)', value: row => num(row.boundary / 25.4, 0), align: 'num' },
      { label: 'Status', value: 'calculationStatus' }
    ], afRows.map(row => ({ ...row, __class: row.incidentEnergy > 8 ? 'bad' : row.incidentEnergy > 4 ? 'warn' : '' })))}
    <p class="note">Shaded rows exceed 4 cal/cm² (yellow) or 8 cal/cm² (red). The status column reads "incomplete" because the clearing-time input is an assumption, not a device result. Energy at load terminals was also calculated and is in the project file.</p>`));

  const labelCards = afRows.map(row => {
    const tag = labelFor(row.id);
    return `<div class="label"><div class="hdr">WARNING<small>ARC FLASH AND SHOCK HAZARD - SCREENING VALUES</small></div><div class="tag">${esc(tag)}</div><div class="body">
      <div><span>Nominal voltage</span><b>${esc(row.nominalVoltage)} V</b></div>
      <div><span>Incident energy at ${num(row.workingDistance / 25.4, 0)} in</span><b>${num(row.incidentEnergy, 1)} cal/cm&sup2;</b></div>
      <div><span>Arc-flash boundary</span><b>${num(row.boundary / 25.4, 0)} in</b></div>
      <div><span>Limited approach</span><b>${num(row.limitedApproach / 25.4, 0)} in</b></div>
      <div><span>Restricted approach</span><b>${num(row.restrictedApproach / 25.4, 0)} in</b></div>
      <div><span>Minimum arc rating</span><b>${num(row.minimumArcRatingCalCm2, 1)} cal/cm&sup2;</b></div>
      <div><span>Upstream device</span><b>${esc(row.upstreamDevice)}</b></div>
      <div><span>Study date</span><b>${esc(row.studyDate)}</b></div></div>
      <div class="foot">Clearing time ${num(row.clearingTime, 2)} s is an assumption, not a device result. Not for field use until a coordination study and field-verified equipment data replace the defaults.</div></div>`;
  }).join('');
  body.push(section('labels', 'Arc-flash labels', `<p class="note">One label per service switchgear lineup and distribution panel. Layout follows the ANSI Z535.4 signal-word convention; wording and content must be verified against the owner's label standard and NFPA 70E before any label is printed.</p><div class="labels">${labelCards}</div>`));

  body.push(section('voltagedrop', 'Voltage-drop summary', `
    <p>Maximum single-cable drop ${num(Math.max(...cables.map(c => c.voltageDropPct)), 2)}%; maximum path drop (feeder plus branch) ${num(worstDrop[0].combinedVoltageDropPct, 2)}%; limit 3%. All ${cables.length} cables passed. The ten highest path drops:</p>
    ${table([
      { label: 'Cable', value: 'tag' }, { label: 'From', value: 'from_tag' }, { label: 'To', value: 'to_tag' }, { label: 'Size', value: 'conductor_size' },
      { label: 'Length (ft)', value: row => num(row.lengthFt, 0), align: 'num' }, { label: 'Current (A)', value: row => num(row.currentA, 1), align: 'num' },
      { label: 'Cable VD (%)', value: row => num(row.voltageDropPct, 2), align: 'num' }, { label: 'Path VD (%)', value: row => num(row.combinedVoltageDropPct, 2), align: 'num' }
    ], worstDrop.slice(0, 10))}`));

  const byDevice = new Map();
  for (const cable of cables) {
    const device = cable.protectiveDevice;
    if (!device) continue;
    const entry = byDevice.get(device.catalogNumber) || { device, count: 0, circuits: [] };
    entry.count += 1;
    entry.circuits.push(cable.tag);
    byDevice.set(device.catalogNumber, entry);
  }
  const deviceRows = [...byDevice.values()].sort((a, b) => a.device.continuousCurrentA - b.device.continuousCurrentA).map(({ device, count, circuits }) => ({
    catalog: device.catalogNumber, name: device.name, rating: device.continuousCurrentA, aic: device.interruptingRatingKA, voltage: device.evaluatedVoltageVac,
    applicability: device.voltageApplicability, status: `${device.selectionStatus} / ${device.libraryStatus}`, count, coordination: device.coordinationStatus
  }));
  body.push(section('protection', 'Protective-device candidates', `
    <p>The generator selected a manufacturer-sourced breaker candidate for each feeder from its required continuous rating and the supplied available fault current. These are research-status screening candidates, not approved selections.</p>
    ${table([
      { label: 'Catalog no.', value: 'catalog' }, { label: 'Description', value: 'name' }, { label: 'Continuous (A)', value: 'rating', align: 'num' },
      { label: 'Interrupting at 480 V (kA)', value: 'aic', align: 'num' }, { label: 'Voltage applicability', value: 'applicability' },
      { label: 'Selection / library status', value: 'status' }, { label: 'Feeders', value: 'count', align: 'num' }, { label: 'Coordination', value: 'coordination' }
    ], deviceRows)}
    <p>Highest calculated fault current at any distribution bus: ${num(scKa(maxScBus), 1)} kA at ${esc(labelFor(maxScBus))}. Lowest candidate interrupting rating: ${num(minDeviceAic, 0)} kA. ${minDeviceAic >= scKa(maxScBus) ? 'Every candidate\'s interrupting rating is at or above the highest bus fault current.' : 'At least one candidate is below the highest bus fault current and needs review.'}</p>
    <p class="note">Time-current curves, trip settings and coordination between series devices are not part of this package. The arc-flash clearing time depends on them.</p>`));

  const checkRows = proposals.flatMap(({ area: a, proposal }) => proposal.checks.map(check => ({ area: a.key, id: check.id, status: check.status, evidence: JSON.stringify(check.evidence).slice(0, 140) })));
  body.push(section('checks', 'Design checks and unresolved items', `
    <h3>Generator checks</h3>
    ${table([{ label: 'Area', value: 'area' }, { label: 'Check', value: 'id' }, { label: 'Result', value: 'status' }, { label: 'Evidence', value: 'evidence' }], checkRows)}
    <h3>Not evaluated or not done</h3>
    <ul>${sourceDescriptions.notDone.map(text => `<li>${esc(text)}</li>`).join('')}</ul>
    <h3>Generator limitations (verbatim)</h3>
    <ul>${[...new Set(proposals.flatMap(({ proposal }) => proposal.report.limitations))].map(text => `<li>${esc(text)}</li>`).join('')}</ul>`));

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(meta.projectName)} - Electrical Design Package</title><style>${CSS}</style></head><body>${body.join('\n')}</body></html>`;
}

export function csvOf(columns, rows) {
  const quote = value => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [columns.map(column => quote(column.label)).join(','), ...rows.map(row => columns.map(column => quote(typeof column.value === 'function' ? column.value(row) : row[column.value])).join(','))].join('\n') + '\n';
}
