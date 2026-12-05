const hasOwnCurve = device => Boolean((device.curve && device.curve.length) || (device.curveProfiles && device.curveProfiles.length));

/**
 * A catalog-number record that carries a `curveLink` takes the curve of the record it points at, while
 * keeping its own identity, ratings and review status.
 */
export function withLinkedCurve(device, source) {
  if (!device?.curveLink || !source || hasOwnCurve(device) || !hasOwnCurve(source)) return device;
  return {
    ...device,
    curve: source.curve ?? null,
    curveProfiles: source.curveProfiles ?? null,
    curveEvidence: source.curveEvidence ?? null,
    curveValidation: source.curveValidation ?? null,
    curveSourceRecordId: source.id
  };
}

/** Loads the curve records that the loaded devices point at and applies them; a failed load leaves the devices as they are. */
export async function attachLinkedCurves(catalog, devices) {
  const ids = devices.filter(device => device.curveLink && !hasOwnCurve(device)).map(device => device.curveLink.recordId);
  if (!ids.length) return devices;
  try {
    const sources = new Map((await catalog.loadDevices(ids)).map(device => [device.id, device]));
    return devices.map(device => withLinkedCurve(device, sources.get(device.curveLink?.recordId)));
  } catch (error) {
    console.error('Failed to load the curve a catalog record points at', error);
    return devices;
  }
}
