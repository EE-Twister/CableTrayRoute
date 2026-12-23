import { channelTrayAllowableArea, isChannelTrayConstruction, normalizeTrayConstruction, table39222AllowableArea } from '../../analysis/trayFill.mjs';

// A what-if run can limit fill to a percentage of the tray cross-section (width x depth) alone.
// NEC 392.22(A)(1) instead caps multiconductor cable area by tray width alone, so on a
// deep tray the planning limit can sit well above the code allowance. Report trays whose
// planning limit exceeds that area so users confirm on the Tray Fill page.
// A channel tray has its own, smaller limits: Table 392.22(A)(5) ventilated and (A)(6) solid.
// They are compared at the figure for more than one cable, since the router fills a tray
// with as many as fit. Unknown construction is treated as ladder, the larger allowance, so
// only unambiguous cases are flagged.
function trayNecAllowance(tray) {
    const width = parseFloat(tray?.width) || 0;
    const construction = normalizeTrayConstruction(tray?.tray_type ?? tray?.trayType) || 'ladder';
    const channel = isChannelTrayConstruction(construction);
    return {
        necArea: channel ? channelTrayAllowableArea(width, construction, 2) : table39222AllowableArea(width, construction),
        construction,
        table: !channel ? '392.22(A)(1)' : construction === 'solid-channel' ? '392.22(A)(6)' : '392.22(A)(5)'
    };
}

export function getTrayNecAdvisories(trays = [], fillLimitPercent = 40) {
    const fillLimit = parseFloat(fillLimitPercent) / 100;
    const advisories = [];
    for (const tray of trays) {
        const width = parseFloat(tray?.width) || 0;
        const planningArea = width * (parseFloat(tray?.height) || 0) * fillLimit;
        const { necArea, construction, table } = trayNecAllowance(tray);
        if (necArea && planningArea > necArea + 1e-9) {
            advisories.push({ tray_id: tray.tray_id, planningArea, necArea, construction, table });
        }
    }
    return advisories;
}

/**
 * The cable area in each tray after a run against its NEC table area, fullest first. The router keeps to that area, but
 * a tray can hold more by cables that were assigned or locked, by a what-if run, or in routes saved before December 2026.
 * @param {any[]} rows the use of each raceway after the run, with `used_in2` @param {any[]} trays
 */
export function getTrayNecUse(rows = [], trays = []) {
    const byId = new Map(trays.filter(tray => (tray?.raceway_type || 'tray') === 'tray').map(tray => [String(tray.tray_id), tray]));
    return rows.flatMap(row => {
        const tray = byId.get(String(row?.tray_id));
        const used = parseFloat(row?.used_in2);
        const { necArea, table } = tray ? trayNecAllowance(tray) : { necArea: null, table: '' };
        return necArea && Number.isFinite(used) ? [{ tray_id: row.tray_id, used, necArea, table, share: (used / necArea) * 100 }] : [];
    }).sort((a, b) => b.share - a.share);
}

/** The readiness warning for those trays: one line, or none. */
export function describeTrayNecAdvisories(advisories = []) {
    if (!advisories.length) return [];
    const tables = [...new Set(advisories.map(item => item.table))].join(', ');
    const listed = advisories.slice(0, 3).map(item => `${item.tray_id}: ${item.planningArea.toFixed(1)} vs ${item.necArea.toFixed(1)} in²`).join('; ');
    return [`${advisories.length} tray(s) allow more fill than NEC Table ${tables} (${listed}${advisories.length > 3 ? '; …' : ''}). This run uses the share of the cross-section alone; confirm on the Tray Fill page.`];
}
