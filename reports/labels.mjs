// The arc flash label template, kept inline so the module has no top-level await.

const template = `<svg xmlns="http://www.w3.org/2000/svg" width="6in" height="4in" viewBox="0 0 600 400">
  <rect width="600" height="400" fill="#ffffff" stroke="#000000" stroke-width="6"/>
  <rect x="0" y="0" width="600" height="110" fill="{{signalColor}}"/>
  <g transform="translate(36 20)">
    <path d="M60 0L120 82H0Z" fill="#ffffff" stroke="#000000" stroke-width="6"/>
    <path d="M60 14L104 68H16Z" fill="{{signalColor}}"/>
    <text x="60" y="60" font-size="66" font-weight="bold" text-anchor="middle" fill="#ffffff">!</text>
  </g>
  <text x="190" y="60" font-size="60" font-weight="bold" fill="#ffffff" font-family="Helvetica, Arial, sans-serif">{{signalWord}}</text>
  <text x="190" y="95" font-size="22" fill="#ffffff" font-family="Helvetica, Arial, sans-serif">ARC FLASH HAZARD</text>
  <line x1="0" y1="110" x2="600" y2="110" stroke="#000000" stroke-width="2"/>
  <text x="300" y="235" font-size="92" font-weight="bold" text-anchor="middle" fill="#000000" opacity="0.08" transform="rotate(-18 300 235)" font-family="Helvetica, Arial, sans-serif">DRAFT</text>
  <g font-family="Helvetica, Arial, sans-serif" font-size="24" fill="#000000">
    <text x="30" y="150">Equipment Tag: <tspan font-weight="bold">{{equipmentTag}}</tspan></text>
    <text x="30" y="180">Nominal Voltage: <tspan font-weight="bold">{{voltage}}</tspan></text>
    <text x="30" y="210">Incident Energy: <tspan font-weight="bold">{{incidentEnergy}}</tspan></text>
    <text x="30" y="240">Working Distance: <tspan font-weight="bold">{{workingDistance}}</tspan></text>
    <text x="30" y="270">Arc Flash Boundary: <tspan font-weight="bold">{{arcFlashBoundary}}</tspan></text>
    <text x="30" y="300">Limited Approach: <tspan font-weight="bold">{{limitedApproach}}</tspan></text>
    <text x="30" y="330">Restricted Approach: <tspan font-weight="bold">{{restrictedApproach}}</tspan></text>
    <text x="30" y="360">Upstream Protective Device: <tspan font-weight="bold">{{upstreamDevice}}</tspan></text>
  </g>
  <g font-family="Helvetica, Arial, sans-serif" font-size="22" fill="#000000">
    <text x="30" y="390">PPE Method: <tspan font-weight="bold">{{ppeCategory}}</tspan></text>
    <text x="320" y="390">Study Date: <tspan font-weight="bold">{{studyDate}}</tspan></text>
  </g>
</svg>`;

// The label used to re-fetch reports/templates/arcflashLabel.svg with a
// top-level await. The file is identical to the inline template (a test keeps
// them in sync), and the await held back every later module in a bundle, so
// page shells could miss DOMContentLoaded.

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateArcFlashLabel(data = {}) {
  let svg = template;
  Object.entries(data).forEach(([k, v]) => {
    const re = new RegExp(`{{${k}}}`, 'g');
    // A replacer function keeps "$" in values (e.g. PNL-$$1) literal.
    svg = svg.replace(re, () => escapeXml(v));
  });
  return svg;
}
