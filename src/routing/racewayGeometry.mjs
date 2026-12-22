export function normalizeRacewayPath(path) {
    if (!Array.isArray(path) || path.length < 2) return null;
    const normalized = path.map(point => Array.isArray(point) ? point.slice(0, 3).map(Number) : []);
    return normalized.every(point => point.length === 3 && point.every(Number.isFinite)) ? normalized : null;
}

const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/**
 * Points of a raceway path that bends, without repeated or in-line points; null
 * for a straight raceway, whose two ends say everything, and for a closed outline,
 * which is not a run at all.
 */
export function bentRacewayPath(path) {
    const points = normalizeRacewayPath(path);
    if (!points) return null;
    if (distance(points[0], points.at(-1)) < 1e-6) return null;
    const kept = [];
    points.forEach(point => {
        if (kept.length && distance(kept.at(-1), point) < 1e-6) return;
        if (kept.length > 1) {
            const [a, b] = kept.slice(-2);
            // b is on the way from a to point when the detour through it adds nothing.
            if (distance(a, b) + distance(b, point) - distance(a, point) < 1e-9 * (1 + distance(a, point))) kept.pop();
        }
        kept.push(point);
    });
    return kept.length > 2 ? kept : null;
}

/** Distance along the path to each of its points. */
export function pathStations(points) {
    const stations = [0];
    for (let i = 1; i < points.length; i++) stations.push(stations[i - 1] + distance(points[i - 1], points[i]));
    return stations;
}

/** Nearest point of the path to p, and its distance along the path. */
export function projectOnPath(p, points, stations = pathStations(points)) {
    let best = null;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const leg = points[i].map((value, d) => value - a[d]);
        const square = leg[0] ** 2 + leg[1] ** 2 + leg[2] ** 2;
        const along = square ? leg.reduce((sum, value, d) => sum + value * (p[d] - a[d]), 0) / square : 0;
        const t = Math.max(0, Math.min(1, along));
        const point = a.map((value, d) => value + t * leg[d]);
        const gap = distance(p, point);
        if (!best || gap < best.gap) best = { gap, point, station: stations[i - 1] + t * Math.sqrt(square) };
    }
    return best;
}

/** The points passed between two distances along the path, in the direction of travel. */
export function pointsBetweenStations(points, stations, from, to) {
    const passed = points.filter((_, i) => stations[i] > Math.min(from, to) + 1e-9 && stations[i] < Math.max(from, to) - 1e-9);
    return from <= to ? passed : passed.reverse();
}

/**
 * Path to route a scheduled raceway along: its own bent path when that runs
 * between the ends in its record, so a path left behind by an edited end is not used.
 */
export function pathMatchingEnds(path, start, end) {
    const points = bentRacewayPath(path);
    if (!points) return null;
    const given = point => point.every(Number.isFinite);
    if (!given(start) && !given(end)) return points;
    const near = (p, q) => !given(q) || distance(p, q) <= 0.1;
    if (near(points[0], start) && near(points.at(-1), end)) return points;
    return near(points.at(-1), start) && near(points[0], end) ? points.reverse() : null;
}

/**
 * Length of a scheduled raceway: along its bent path when it has one, else end to end.
 * @returns {number}
 */
export function racewayRunLength(path, start, end) {
    const points = pathMatchingEnds(path, start, end);
    return points ? pathStations(points).at(-1) : distance(start, end);
}
