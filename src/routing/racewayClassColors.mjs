/** Raceway colors by cable class, shared by the 3D viewer and the flat drawing used without WebGL. */
const RACEWAY_CLASS_COLORS = {
  HV: 0xc2410c,
  MV: 0xb45309,
  LV: 0x2563eb,
  CONTROL: 0x0f766e,
  SIGNAL: 0x7c3aed,
  INSTRUMENT: 0x7c3aed,
  INSTRUMENTATION: 0x7c3aed,
  COMMUNICATION: 0x047857,
  COMMUNICATIONS: 0x047857
};

const RACEWAY_CLASS_PALETTE = [0xbe123c, 0x0369a1, 0x047857, 0x7e22ce, 0xa16207, 0x0f766e];

export const UNCLASSED_RACEWAY_COLOR = 0x3f648c;

export const normalizedCableGroup = value => String(value || '').trim().toUpperCase();

export const racewayClassColor = (group, fallback = UNCLASSED_RACEWAY_COLOR) => {
  const normalized = normalizedCableGroup(group);
  if (!normalized) return fallback;
  if (RACEWAY_CLASS_COLORS[normalized]) return RACEWAY_CLASS_COLORS[normalized];
  const hash = [...normalized].reduce((value, character) => ((value * 31) + character.charCodeAt(0)) >>> 0, 0);
  return RACEWAY_CLASS_PALETTE[hash % RACEWAY_CLASS_PALETTE.length];
};

export const hexColor = color => `#${Number(color).toString(16).padStart(6, '0')}`;

export const racewayMatchesFilter = (raceway, filter, selectedCableGroup) => {
  if (!raceway || filter === 'all') return true;
  const racewayGroup = normalizedCableGroup(raceway.allowedGroup);
  if (filter === 'compatible') {
    return !selectedCableGroup || !racewayGroup || racewayGroup === selectedCableGroup;
  }
  if (filter.startsWith('group:')) return racewayGroup === normalizedCableGroup(filter.slice(6));
  return true;
};

export const normalizedRacewayFilter = filter => {
  const normalized = String(filter || 'compatible').trim();
  return normalized === 'all' || normalized === 'compatible' || normalized.startsWith('group:')
    ? normalized
    : 'compatible';
};

export const summarizeRacewayFilter = ({ raceways, visibleCount, filter, selectedCableGroup }) => {
  const classCounts = {};
  raceways.forEach(raceway => {
    const group = raceway.allowedGroup || 'OPEN';
    classCounts[group] = (classCounts[group] || 0) + 1;
  });
  return {
    mode: filter,
    selectedCableGroup,
    visibleCount,
    totalCount: raceways.length,
    classCounts,
    classColors: Object.fromEntries(Object.keys(classCounts).map(group => [
      group,
      hexColor(racewayClassColor(group === 'OPEN' ? '' : group))
    ]))
  };
};
