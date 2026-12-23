/** One bar for each harmonic order against the limit for a single order: which order needs the filter? */
export const spectrumModel = (orders, limit, title) => {
  const sorted = [...orders].filter(item => item.order > 1).sort((a, b) => a.order - b.order);
  const most = Math.max(...sorted.map(item => item.pct));
  return {
    type: 'bars', title, description: 'Voltage distortion of each harmonic order', unit: '%', digits: 2, series: ['Voltage distortion'],
    groups: sorted.map(item => ({ label: String(item.order), values: [item.pct], governs: item.pct === most })),
    limits: [{ value: limit, label: `One order ${limit}%` }],
  };
};
