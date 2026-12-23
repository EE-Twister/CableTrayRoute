// @ts-check
/**
 * What a study of the network does with a second utility on it. Load flow holds one reference for each network, so all
 * the load comes from there.
 * @param {{ unusedSources?: { used: string, unused: string[] }[] } | null | undefined} model from buildLoadFlowModel()
 * @returns {string[]}
 */
export function unusedSourceNotes(model) {
  return (model?.unusedSources || []).map(({ used, unused }) => {
    const several = unused.length > 1;
    return `${[used, ...unused].join(', ').replace(/, ([^,]*)$/, ' and $1')} feed one network. This study takes all of its load from ${used} and nothing from ${unused.join(', ')}. The real load is shared, and losing ${used} counts here as losing the supply. To see the network on ${several ? 'another' : unused[0]}, open the breaker of ${used} on the One-Line.`;
  });
}
