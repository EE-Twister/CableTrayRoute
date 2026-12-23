/** A saved route names its raceway "conduit", "ductbank" or "raceway", not only "tray". Only the rest is in the field. */
export const isFieldSegment = segment => {
    const type = String(segment?.type || '').toLowerCase();
    return type ? type === 'field' : !(segment?.tray_id || segment?.raceway_id || segment?.conduit_id);
};
