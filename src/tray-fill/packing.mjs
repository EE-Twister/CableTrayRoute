/**
 * Where the cables of Tray Fill lie in the drawing. The larger ones, which NEC 392.22 wants in one layer, stand side by side on the bottom,
 * the smaller ones stack beside them. It is a picture: the code result comes from analysis/trayFill.mjs.
 */
import { conductorSizeRank } from '../routing/racewaySizingModel.mjs';

/** 4/0 and larger, single conductors from 1/0, and bound groups lie in one layer. */
export function splitLargeSmall(cables) {
  const [low, high] = [conductorSizeRank('1/0 AWG'), conductorSizeRank('4/0 AWG')];
  const isLarge = cable => {
    const rank = conductorSizeRank(cable.size);
    return Boolean(cable.isGroup || cable.OD >= 1.55 || (cable.count === 1 && rank >= low && rank <= high));
  };
  return { large: cables.filter(isLarge), small: cables.filter(cable => !isLarge(cable)) };
}

/** Three or four single power conductors with one Circuit Group number are bound together and laid as one. */
export function bindCircuitGroups(cables) {
  const byKey = new Map();
  cables.forEach(cable => {
    if (!cable.circuitGroup) return;
    const key = `${cable.zone}_${cable.circuitGroup}`;
    byKey.set(key, [...(byKey.get(key) || []), cable]);
  });
  const problems = [];
  const bound = new Set();
  const laid = [];
  byKey.forEach(members => {
    const [{ zone, circuitGroup }] = members;
    if (!(members.length === 3 || members.length === 4) || !members.every(member => member.cableType === 'Power' && member.count === 1)) {
      problems.push(`Circuit Group ${circuitGroup} in compartment ${zone} must hold 3 or 4 single-conductor power cables.`);
      return;
    }
    members.forEach(member => bound.add(member));
    const maxOD = Math.max(...members.map(member => member.OD));
    const r = maxOD / 2;
    const offsets = members.length === 3
      ? [{ x: -r, y: -r / Math.sqrt(3) }, { x: r, y: -r / Math.sqrt(3) }, { x: 0, y: 2 / Math.sqrt(3) * r }]
      : [{ x: -r, y: -r }, { x: r, y: -r }, { x: -r, y: r }, { x: r, y: r }];
    laid.push({
      tag: members.map(member => member.tag).join('+'), cableType: 'Power', count: members.length, size: members.map(member => member.size).join('+'),
      OD: maxOD * (members.length === 3 ? 1 + 2 / Math.sqrt(3) : Math.SQRT2 + 1), zone, circuitGroup, isGroup: true, members, offsets, spacingGap: 2.15 * maxOD,
    });
  });
  return { cables: [...laid, ...cables.filter(cable => !bound.has(cable))], problems };
}

// (1) The large ones side by side on the bottom, with a gap by the larger of two where spacing is asked for. The width of the tray does not stop them.
function placeLargeIgnoreBounds(largeCables, spacingEnabled) {
  // --- SORT largeCables BY DESCENDING OD (largest → smallest) ---
  const sortedLarge = largeCables.slice().sort((a, b) => b.OD - a.OD);

  const placed = [];
  sortedLarge.forEach((c, i) => {
    const r = c.OD / 2;
    let xCenter;
    if (i === 0) {
      // First large cable: center at r
      xCenter = r;
    } else {
      const prev = placed[i - 1];
      if (spacingEnabled) {
        const prevGap = prev.spacingGap || (2 * prev.r);
        const currGap = c.spacingGap || (2 * r);
        const gap = Math.max(prevGap, currGap);
        xCenter = prev.x + prev.r + gap + r;
      } else {
        // No extra spacing: edge‐to‐edge
        xCenter = prev.x + prev.r + r;
      }
    }
    const placedObj = Object.assign({}, c, {
      x: xCenter,
      y: r,
      r: r
    });
    placed.push(placedObj);
  });
  return placed;
}

// (2) The small ones, each as low as it goes against the bottom, the barrier or two cables already laid.
function placeSmallByPacking(smallCables, trayW, barrierX, basePlaced) {
  // Copy basePlaced into new array
  const placed = basePlaced.map(p => ({ ...p }));
  // Sort small descending by OD
  const sorted = smallCables.slice().sort((a, b) => b.OD - a.OD);
  const EPS = 1e-6;

  sorted.forEach(c => {
    const r = c.OD / 2;
    let best = { x: null, y: Infinity };
    const candidates = [];

    // A1) Floor‐only at x = barrierX + r, y = r
    candidates.push({ x: barrierX + r, y: r });

    // A2) Tangent to floor + each placed p → x = p.x ± (p.r + r), y = r
    placed.forEach(p => {
      const leftX  = p.x - (p.r + r);
      const rightX = p.x + (p.r + r);
      if (leftX >= barrierX + r - EPS && leftX <= trayW - r + EPS) {
        candidates.push({ x: leftX, y: r });
      }
      if (rightX >= barrierX + r - EPS && rightX <= trayW - r + EPS) {
        candidates.push({ x: rightX, y: r });
      }
    });

    // A3) Tangent to two placed circles p & q (circle‐circle intersection)
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const R1 = p.r + r;
      for (let j = i + 1; j < placed.length; j++) {
        const q = placed[j];
        const R2 = q.r + r;
        const dx = q.x - p.x, dy = q.y - p.y;
        const d2 = dx*dx + dy*dy, d = Math.sqrt(d2);
        if (
          d < EPS ||
          d > (R1 + R2) - EPS ||
          d < Math.abs(R1 - R2) + EPS
        ) {
          continue;
        }
        const a = (R1*R1 - R2*R2 + d2) / (2 * d);
        const h2 = R1*R1 - a*a;
        if (h2 < -EPS) continue;
        const h = Math.sqrt(Math.max(0, h2));
        const xm = p.x + (a * dx / d);
        const ym = p.y + (a * dy / d);
        const rx = -dy * (h / d), ry = dx * (h / d);

        const cand1 = { x: xm + rx, y: ym + ry };
        const cand2 = { x: xm - rx, y: ym - ry };
        [cand1, cand2].forEach(({ x, y }) => {
          if (
            x >= barrierX + r - EPS &&
            x <= trayW - r + EPS &&
            y >= r - EPS
          ) {
            candidates.push({ x: x, y: y });
          }
        });
      }
    }

    // A4) Tangent to barrier + each placed circle p
    placed.forEach(p => {
      const cx = barrierX + r;
      const dx = Math.abs(cx - p.x);
      const R = p.r + r;
      if (dx < R - EPS) {
        const offset = Math.sqrt(Math.max(0, R*R - dx*dx));
        const yCand1 = p.y + offset;
        if (yCand1 >= r - EPS) {
          candidates.push({ x: cx, y: yCand1 });
        }
      }
    });

    // B) FILTER valid candidates (in‐bounds, no overlap)
    candidates.forEach(pos => {
      const xCand = pos.x, yCand = pos.y;
      if (xCand - r < barrierX - EPS || xCand + r > trayW + EPS) return;
      if (yCand - r < -EPS) return;
      let overl = false;
      for (const p of placed) {
        const dx = xCand - p.x, dy = yCand - p.y;
        const req = p.r + r;
        if (dx*dx + dy*dy < (req - EPS)*(req - EPS)) {
          overl = true;
          break;
        }
      }
      if (!overl) {
        if (
          yCand < best.y - EPS ||
          (Math.abs(yCand - best.y) < EPS && xCand < best.x)
        ) {
          best = { x: xCand, y: yCand };
        }
      }
    });

    // C) FALL BACK if no valid tangent found
    if (best.x === null) {
      const xForced = barrierX + r;
      let yForced = r;
      placed.forEach(p => {
        const dx = Math.abs(xForced - p.x);
        if (dx < p.r + r - EPS) {
          const supTop = p.y + p.r + r;
          if (supTop > yForced) yForced = supTop;
        }
      });
      best = { x: xForced, y: yForced };
    }

    // D) Commit placement
    placed.push({ ...c, x: best.x, y: best.y, r });
  });

  return placed;
}

/** One compartment, and how much of its width is taken. */
function placeZone(zoneCables, maxWidth, spacingEnabled) {
  const { large: gLarge, small: gSmall } = splitLargeSmall(zoneCables);
  let largePlaced = [];
  if (gLarge.length > 0) {
    largePlaced = placeLargeIgnoreBounds(gLarge, spacingEnabled);
  }
  let barrierX = 0;
  if (largePlaced.length > 0) {
    barrierX = Math.max(...largePlaced.map(p => p.x + p.r));
  }
  let finalPlaced = largePlaced;
  if (gSmall.length > 0) {
    finalPlaced = placeSmallByPacking(gSmall, maxWidth, barrierX, largePlaced);
  }
  const placed = largePlaced.concat(finalPlaced.slice(largePlaced.length));
  const widthUsed = placed.length > 0 ? Math.max(...placed.map(p => p.x + p.r)) : 0;
  return { placed, widthUsed, barrierX, largeCount: gLarge.length, smallCount: gSmall.length };
}

/**
 * The drawing of a whole tray.
 * @param {{ compartments: any[], cables: any[], spacing: boolean }} input cables with OD, count, size, zone and parallelCount. One without a diameter is left out.
 */
export function layOutTray({ compartments, cables, spacing }) {
  // Parallel cables each take their place.
  const each = cables.filter(cable => cable.OD > 0).flatMap(cable => Array.from({ length: Math.min(200, cable.parallelCount || 1) }, () => cable));
  const { cables: bound, problems } = bindCircuitGroups(each);
  const layouts = compartments.map(comp => {
    const laid = placeZone(bound.filter(cable => cable.zone === comp.id), comp.width, spacing);
    return {
      comp, compWidth: comp.width, compDepth: comp.depth, placed: laid.placed, barrierX: laid.barrierX, widthUsed: laid.widthUsed, largeCount: laid.largeCount, smallCount: laid.smallCount,
      tooWide: laid.placed.filter(cable => cable.x + cable.r > comp.width + 1e-6).length, tooHigh: laid.placed.filter(cable => cable.y + cable.r > comp.depth + 1e-6).length,
    };
  });
  return { layouts, problems };
}
