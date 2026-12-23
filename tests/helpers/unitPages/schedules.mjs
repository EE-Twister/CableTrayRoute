/** The schedules and the pages that work from them. The tables of the schedules themselves are in tests/scheduleUnits.test.mjs. */
export default {
  voltagedropstudy: {
    project: store => store.setCables([{ tag: 'BR-1', from_tag: 'MCC-1', to_tag: 'PUMP-1', conductor_size: '#8 AWG', conductor_material: 'Copper', length: 210, est_load: 34, operating_voltage: 480, phases: 3, cable_type: 'Power' }]),
    press: '#run-btn',
    regions: ['summary', 'voltage-path', 'results'],
    // 210 ft = 64.0 m
    shows: [/Length ?64\.0 m/, /Length \(m\)/, /could be about \d+(\.\d+)? m long/],
    neverShows: [/\d ft\b/, /\(ft\)/]
  },
  spoolsheets: {
    press: ['#trySpoolRun', '#generateBtn'],
    type: { sectionLength: ['10', '3.048'], maxShippingLengthFt: ['40', '12.192'], tryLengthFt: ['100', '30.48'], tryWidthIn: ['12', '304.8'] },
    regions: ['spoolAnswer', 'spoolKpis', 'results', 'spoolConstraintSummary'],
    // 100 ft = 30.5 m against 40 ft = 12.2 m; 2 lb/ft x 100 ft = 200 lb = 90.7 kg; 250 lb = 113 kg
    shows: [/Longest spool ?30\.5 m/, /12\.2 m/, /Heaviest spool ?90\.7 kg/, /Length \(m\)/, /Weight \(kg\)/, /Width \(mm\)/],
    neverShows: [/\d ft\b/, /\d lb\b/, /\((ft|lb|in)\)/]
  },
  procurementschedule: {
    start: page => {
      const typed = page.document.querySelector('[name="lengthBasis"][value="typed"]');
      page.document.querySelectorAll('[name="lengthBasis"]').forEach(choice => { choice.checked = choice === typed; });
      typed.dispatchEvent(new Event('change', { bubbles: true }));
    },
    press: '#generateBtn',
    type: { '[data-cut="length"]': ['400', '121.92'] },
    regions: ['orderAnswer', 'reelBars', 'summaryTable', 'lineItemsTable'],
    // 400 ft and 3% for trim = 412 ft = 126 m, cut from a 500 ft reel = 152 m. A reel size keeps the name its maker gives it.
    shows: [/Order 1 reel, 152 m in all, for 1 cut of 126 m together/, /Cut 1: 126 m/, /Total ordered ?152/, /Total Ordered \(m\)/, /Cut 1 · 126 m/],
    neverShows: [/\d ft\b(?! \d)/]
  },
  mcclineup: {
    project: async store => {
      globalThis.CSS ??= { escape: String };
      await (await import('../samplePages.mjs')).loadSample(store);
    },
    type: { '[data-mcc-lineup-field="sectionDepthIn"]': ['24', '609.6'] },
    regions: ['mcc-answer', 'mcc-section-bars', 'mcc-validation-list', 'mcc-elevation-preview', 'mcc-section-list'],
    // 72 in = 1829 mm, 24 in = 610 mm, 90 in = 2286 mm
    shows: [/Bucket height in Section 1 ?0 mm ?room 1829 mm/, /Free: 1829 mm/, /508 mm W x 610 mm D x 2286 mm H/, /Vertical Wireway \(mm\)/, /Height \(mm\)/],
    neverShows: [/\d in\b/]
  },
  equipmentarrangements: {
    start: page => { page.byId('equipment-source').value = 'custom'; },
    type: { 'room-width': ['40', '12.192'], 'room-depth': ['20', '6.096'], 'equipment-width': ['5', '1.524'], 'equipment-depth': ['3', '0.9144'], 'equipment-voltage': '480V' },
    press: ['#apply-room', '#add-equipment'],
    regions: ['arrangement-answer', 'equipment-arrangement-canvas', 'equipment-elevation-canvas', 'arrangement-summary', 'clearance-detail-list'],
    // 40 ft = 12.2 m, 20 ft = 6.10 m, 5 ft x 3 ft = 1.52 m x 0.914 m, and 480 V facing a concrete wall (condition 2) needs 3.5 ft = 1.07 m
    shows: [/12\.2 m room width/, /6\.10 m room depth/, /1\.52 x 0\.914 m/, /1\.07 m, Condition 2/],
    neverShows: [/\d ft\b/]
  },
  designrulechecker: {
    project: async store => (await import('../samplePages.mjs')).loadSample(store, () => {
      store.setTrays([{ tray_id: 'TR-1', inside_width: 12, tray_depth: 4, current_fill: 24, start_x: 0, end_x: 10 }]);
    }),
    press: '#drc-run-btn',
    regions: ['drc-results'],
    // 12 in = 305 mm, 4 in = 102 mm, 24 in² = 15,484 mm²
    shows: [/Inside width: 305 mm, depth: 102 mm, aggregate fill: 15,?48\d mm²/, /"CBL-SWBD-XFMR-101"/]
  }
  // Field View and the Submittal have no Units control of their own; they show US units, as the schedules store them.
};
