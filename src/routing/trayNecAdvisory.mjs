import { channelTrayAllowableArea, isChannelTrayConstruction, normalizeTrayConstruction, table39222AllowableArea } from '../../analysis/trayFill.mjs';

// The router limits fill to a percentage of the tray cross-section (width x depth).
// NEC 392.22(A)(1) instead caps multiconductor cable area by tray width alone, so on a
// deep tray the planning limit can sit well above the code allowance. Report trays whose
// planning limit exceeds that area so users confirm on the Tray Fill page.
// A channel tray has its own, smaller limits: Table 392.22(A)(5) ventilated and (A)(6) solid.
// They are compared at the figure for more than one cable, since the router fills a tray
// with as many as fit. Unknown construction is treated as ladder, the larger allowance, so
// only unambiguous cases are flagged.
export function getTrayNecAdvisories(trays = [], fillLimitPercent = 40) {
    const fillLimit = parseFloat(fillLimitPercent) / 100;
    const advisories = [];
    for (const tray of trays) {
        const width = parseFloat(tray?.width) || 0;
        const planningArea = width * (parseFloat(tray?.height) || 0) * fillLimit;
        const construction = normalizeTrayConstruction(tray?.tray_type ?? tray?.trayType) || 'ladder';
        const channel = isChannelTrayConstruction(construction);
        const necArea = channel ? channelTrayAllowableArea(width, construction, 2) : table39222AllowableArea(width, construction);
        const table = !channel ? '392.22(A)(1)' : construction === 'solid-channel' ? '392.22(A)(6)' : '392.22(A)(5)';
        if (necArea && planningArea > necArea + 1e-9) {
            advisories.push({ tray_id: tray.tray_id, planningArea, necArea, construction, table });
        }
    }
    return advisories;
}

/** The readiness warning for those trays: one line, or none. */
export function describeTrayNecAdvisories(advisories = []) {
    if (!advisories.length) return [];
    const tables = [...new Set(advisories.map(item => item.table))].join(', ');
    const listed = advisories.slice(0, 3).map(item => `${item.tray_id}: ${item.planningArea.toFixed(1)} vs ${item.necArea.toFixed(1)} in²`).join('; ');
    return [`${advisories.length} tray(s) allow more fill than NEC Table ${tables} (${listed}${advisories.length > 3 ? '; …' : ''}). The router uses a cross-section percentage; confirm on the Tray Fill page.`];
}
