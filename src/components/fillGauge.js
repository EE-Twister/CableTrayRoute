/**
 * fillGauge.js: reusable semi-circular SVG fill gauge component.
 *
 * Usage:
 *   import { createFillGauge } from './src/components/fillGauge.js';
 *   const gauge = createFillGauge('my-container-id', { label: 'Tray Fill %' });
 *   gauge.update(35.2, 40); // percent, and the limit that applies
 */

const DEFAULT_ZONES = [
  { limit: 40,  color: 'var(--chart-pass)' }, // green  — safe (0–40%)
  { limit: 50,  color: 'var(--chart-warn)' }, // yellow — caution (40–50%)
  { limit: 200, color: 'var(--chart-fail)' }, // red    — over limit (50%+)
];

/**
 * @param {string} containerId - ID of the DOM element to render into.
 * @param {object} [options]
 * @param {number} [options.width=200]         - SVG viewBox width in px.
 * @param {number} [options.strokeWidth=18]    - Arc stroke width.
 * @param {string} [options.label='Fill %']    - Label shown below numeric value.
 * @param {Array}  [options.zones]             - Color zone thresholds.
 * @returns {{ update: function(number, number=): void }}
 */
export function createFillGauge(containerId, options = {}) {
  const {
    width = 200,
    strokeWidth = 18,
    label = 'Fill %',
    zones = DEFAULT_ZONES,
  } = options;

  const height = Math.round(width * 0.62);
  const cx = width / 2;
  const cy = height - strokeWidth / 2 - 2; // arc center near the bottom
  const r  = cx - strokeWidth;             // radius leaves room for stroke

  const container = document.getElementById(containerId);
  if (!container) return { update: () => {} };

  const svgNS = 'http://www.w3.org/2000/svg';

  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('role', 'meter');
  svg.setAttribute('aria-label', `${label} gauge`);
  svg.setAttribute('aria-valuemin', '0');
  svg.setAttribute('aria-valuemax', '100');
  svg.setAttribute('aria-valuenow', '0');

  // ── Track: grey full semicircle ───────────────────────────────────────────
  const track = document.createElementNS(svgNS, 'path');
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke', 'var(--border-color, #cbd5e1)');
  track.setAttribute('stroke-width', String(strokeWidth));
  track.setAttribute('stroke-linecap', 'round');
  track.setAttribute('d', semicircleArc(cx, cy, r));

  // ── Fill arc: updates on each .update() call ──────────────────────────────
  const fillArc = document.createElementNS(svgNS, 'path');
  fillArc.setAttribute('fill', 'none');
  fillArc.setAttribute('stroke-width', String(strokeWidth));
  fillArc.setAttribute('stroke-linecap', 'round');
  fillArc.setAttribute('stroke', zones[0].color);
  // Start collapsed (zero-length arc at leftmost point)
  fillArc.setAttribute('d', `M ${cx - r} ${cy} L ${cx - r} ${cy}`);

  // ── Limit marks: the limit that applies once update() gives one, 40 % and 50 % until then ──
  const markLimits = limits => {
    svg.querySelectorAll('.fill-gauge-limit').forEach(line => line.remove());
    limits.forEach(pct => {
      const inner = arcPoint(cx, cy, r - strokeWidth * 0.65, pct);
      const outer = arcPoint(cx, cy, r + strokeWidth * 0.65, pct);
      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('class', 'fill-gauge-limit');
      line.setAttribute('x1', String(inner.x));
      line.setAttribute('y1', String(inner.y));
      line.setAttribute('x2', String(outer.x));
      line.setAttribute('y2', String(outer.y));
      line.setAttribute('stroke', 'var(--text-color, #1e293b)');
      line.setAttribute('stroke-width', '2');
      line.setAttribute('stroke-linecap', 'round');
      svg.appendChild(line);
    });
  };

  // ── Numeric value text ────────────────────────────────────────────────────
  const valueText = document.createElementNS(svgNS, 'text');
  valueText.setAttribute('x', String(cx));
  valueText.setAttribute('y', String(cy - 4));
  valueText.setAttribute('text-anchor', 'middle');
  valueText.setAttribute('dominant-baseline', 'auto');
  valueText.setAttribute('font-size', String(Math.round(width * 0.15)));
  valueText.setAttribute('font-weight', 'bold');
  valueText.setAttribute('fill', 'var(--text-color, #1e293b)');
  valueText.textContent = '—';

  // The caption is ordinary text under the arc, so a long one wraps instead of covering the number.
  const caption = document.createElement('p');
  caption.className = 'fill-gauge-caption';
  caption.textContent = label;

  svg.append(track, fillArc, valueText);
  markLimits([40, 50]);
  const gauge = document.createElement('div');
  gauge.className = 'fill-gauge';
  gauge.append(svg, caption);
  container.appendChild(gauge);

  // ── Public API ────────────────────────────────────────────────────────────
  function update(percentage, allowedLimit = null) {
    const pct = Math.max(0, percentage);
    const color = getColorForValue(pct, zones, allowedLimit);

    if (pct <= 0) {
      fillArc.setAttribute('d', `M ${cx - r} ${cy} L ${cx - r} ${cy}`);
    } else if (pct >= 100) {
      // Draw full semicircle for 100 %+
      fillArc.setAttribute('d', semicircleArc(cx, cy, r));
    } else {
      const { x: xe, y: ye } = arcPoint(cx, cy, r, pct);
      fillArc.setAttribute('d', `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${xe} ${ye}`);
    }

    fillArc.setAttribute('stroke', color);
    valueText.textContent = `${percentage.toFixed(1)}%`;
    if (Number.isFinite(allowedLimit) && allowedLimit > 0) markLimits([Math.min(allowedLimit, 100)]);
    svg.setAttribute('aria-valuenow', percentage.toFixed(1));
  }

  return { update };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Convert a fill percentage (0–100) to an (x, y) point on the gauge arc.
 * 0 % → leftmost point, 100 % → rightmost point, 50 % → top.
 */
function arcPoint(cx, cy, r, pct) {
  // Map 0% → 180°, 100% → 0° in standard trig (counter-clockwise from right)
  const theta = Math.PI - (pct / 100) * Math.PI;
  return {
    x: cx + r * Math.cos(theta),
    y: cy - r * Math.sin(theta), // SVG Y is inverted
  };
}

/** Full semicircle from left (180°) to right (0°) through the top. */
function semicircleArc(cx, cy, r) {
  return `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
}

function getZoneColor(pct, zones) {
  for (const zone of zones) {
    if (pct <= zone.limit) return zone.color;
  }
  return zones[zones.length - 1].color;
}

function getColorForValue(pct, zones, allowedLimit) {
  if (!Number.isFinite(allowedLimit) || allowedLimit <= 0) {
    return getZoneColor(pct, zones);
  }
  if (pct > allowedLimit) return 'var(--chart-fail)';
  if (pct > allowedLimit * 0.9) return 'var(--chart-warn)';
  return 'var(--chart-pass)';
}
