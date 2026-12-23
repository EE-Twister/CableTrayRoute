/**
 * What the structural pages draw from their inputs, and the numbers they show in the drawing. Each entry has the
 * `title`, `fields` and `draw` of an input sketch (src/components/inputSketch.mjs). They calculate with the page's own functions, so
 * the drawing and the result can't disagree.
 */
import { calcWindForce } from '../../analysis/windLoad.mjs';
import { calcBraceForces, sdcName } from '../../analysis/seismicBracing.mjs';
import { calcMaxSpan, NEMA_LOAD_CLASSES } from '../../analysis/supportSpan.mjs';
import { formatMeasure, unitLabel } from '../units/unitLayer.mjs';
import { measured } from './sketchFields.mjs';
import { END_VIEW_HEIGHT, PLAN_VIEW_HEIGHT, SIDE_VIEW_HEIGHT, trayEndView, trayPlanView, traySideView, trayViewsLayout } from './trayViews.mjs';

const FILL = { empty: 0.05, partial: 0.45, full: 0.95 };
const everyTray = id => Boolean(globalThis.document?.getElementById(id)?.checked);
const FROM_SCHEDULE = 'Each tray with its own cables';
const attempt = calculate => { try { return calculate(); } catch { return null; } };
const optional = value => (value?.number === null || value === undefined ? undefined : value.number);
// The pages write pounds of force as lb.
const pounds = value => formatMeasure(value, 'lbf', { digits: 0 }).replace('lbf', 'lb');
const perFoot = (value, digits = 1) => formatMeasure(value, 'lbf/ft', { digits }).replace('lbf', 'lb');
const bare = value => (value.number === null ? '?' : formatMeasure(value.number, 'lbf/ft', { digits: Number.isInteger(value.number) ? 0 : 1, label: false }));
const weightText = (name, value) => `${name} ${value.text.replace('lbf', 'lb')}`;

// ---------------------------------------------------------------- Wind Load

const windPush = values => (values.speed.number === null || values.height.number === null || !(values.side.number > 0) || !(values.span.number > 0) ? null : attempt(() => calcWindForce({
  V: values.speed.number, z_ft: values.height.number, exposure: values.exposure.value, K_zt: values.kzt.num(1), sideHeight_in: values.side.number, spanLength_ft: values.span.number,
  trayConstruction: values.construction.value, fillLevel: values.fill.value, coverCondition: values.cover.value,
  forceCoefficientOverride: optional(values.coefficient), projectedAreaFactor: values.area.num(1),
})));

export const windSketch = {
  title: 'Wind on the tray',
  fields: {
    speed: measured('#wind-speed', 'Wind speed', 'mph'),
    height: measured('#tray-height', 'Height above grade', 'ft'),
    width: measured('#tray-width', 'Tray width', 'in'),
    side: measured('#side-height', 'Side height', 'in'),
    span: measured('#span-length', 'Support span', 'ft'),
    cover: { input: '#cover-condition', label: 'Cover' },
    fill: { input: '#fill-level', label: 'Fill' },
    weight: measured('#cable-weight', 'Cable load', 'lb/ft', { optional: true }),
    everyTray: { input: '#mode-schedule', label: 'Every tray of the project' },
    exposure: { input: '#exposure', label: 'Exposure' },
    construction: { input: '#tray-construction', label: 'Construction' },
    kzt: { input: '#k-zt', label: 'Topographic factor', optional: true },
    coefficient: { input: '#force-coefficient-override', label: 'Cf override', optional: true },
    area: { input: '#projected-area-factor', label: 'Area factor', optional: true },
  },
  draw(values, { width }) {
    const push = windPush(values);
    const views = trayViewsLayout(width, [
      { height: END_VIEW_HEIGHT, draw: box => trayEndView(box, {
        height: values.height, trayWidth: values.width, wind: values.speed, cover: values.cover, fillField: 'fill',
        fill: FILL[values.fill.value] ?? 0.45, windForce: push ? perFoot(push.windForce_per_ft) : '',
      }) },
      { height: SIDE_VIEW_HEIGHT, draw: box => traySideView(box, {
        span: values.span, loads: [values.everyTray?.value === true ? { field: 'everyTray', text: FROM_SCHEDULE, share: 0.4 } : values.weight.number ? { field: 'weight', text: weightText('Cables', values.weight), share: values.weight.num(0) / 100 } : { field: 'weight', text: 'Cable load not entered', share: 0 }],
        support: push ? { field: 'span', text: `${pounds(push.windForce_lbs)} sideways each` } : null,
      }) },
    ]);
    return { ...views, description: `Tray ${values.width.text} wide with sides ${values.side.text} high, ${values.height.text} above grade, on supports ${values.span.text} apart, in a wind of ${values.speed.text}${push ? `. The wind pushes ${perFoot(push.windForce_per_ft)}` : ''}` };
  },
};

// ---------------------------------------------------------------- Seismic Bracing

const braceForces = values => (values.sds.number === null || values.sd1.number === null || !(values.roof.number > 0) || values.height.number === null || !(values.weight.number > 0) || values.height.number > values.roof.number
  ? null : attempt(() => calcBraceForces({ sds: values.sds.number, sd1: values.sd1.number, riskCategory: values.risk.value, wp: values.weight.number, z: values.height.number, h: values.roof.number, ip: values.ip.num(1), edition: values.edition?.value })));

export const seismicSketch = {
  title: 'Tray, braces and building',
  fields: {
    sds: { input: '#sds', label: 'SDS', unit: 'g' },
    sd1: { input: '#sd1', label: 'SD1', unit: 'g' },
    height: measured('#trayHeight', 'Tray height', 'ft'),
    roof: measured('#buildingHeight', 'Roof height', 'ft'),
    weight: { ...measured('#wpPerFt', 'Weight of tray and cables', 'lb/ft'), get optional() { return everyTray('modeSchedule'); } },
    everyTray: { input: '#modeSchedule', label: 'Every tray of the project' },
    risk: { input: '#riskCategory', label: 'Risk category' },
    ip: { input: '#ip', label: 'Importance factor' },
    edition: { input: '#edition', label: 'Edition' },
  },
  draw(values, { width }) {
    const forces = braceForces(values);
    const all = values.everyTray?.value === true;
    const braces = forces?.bracingRequired ? all ? {
      lateralFt: forces.maxLateralSpacing, longFt: forces.maxLongSpacing,
      lateral: `Sideways: every ${formatMeasure(forces.maxLateralSpacing, 'ft', { digits: 0 })}`, long: `Lengthwise: every ${formatMeasure(forces.maxLongSpacing, 'ft', { digits: 0 })}`,
    } : {
      lateralFt: forces.maxLateralSpacing, longFt: forces.maxLongSpacing,
      lateral: `Sideways: ${pounds(forces.lateralForce * forces.maxLateralSpacing)} each, every ${formatMeasure(forces.maxLateralSpacing, 'ft', { digits: 0 })}`,
      long: `Lengthwise: ${pounds(forces.longitudinalForce * forces.maxLongSpacing)} each, every ${formatMeasure(forces.maxLongSpacing, 'ft', { digits: 0 })}`,
    } : null;
    const none = forces ? `No braces needed in category ${sdcName(forces.sdc)}` : 'Braces show when every value is in';
    const views = trayViewsLayout(width, [
      { height: END_VIEW_HEIGHT, draw: box => trayEndView(box, { height: values.height, trayWidth: null, roof: values.roof, shake: values.sds, title: 'Seen from the end' }) },
      { height: PLAN_VIEW_HEIGHT, draw: box => trayPlanView(box, { braces, none, load: all ? { field: 'everyTray', text: FROM_SCHEDULE } : { field: 'weight', text: weightText('Tray and cables', values.weight) } }) },
    ]);
    return { ...views, description: `Tray ${values.height.text} high in a building with its roof at ${values.roof.text}. ${braces ? `${braces.lateral}. ${braces.long}` : none}` };
  },
};

// ---------------------------------------------------------------- Support Span

export const spanSketch = {
  title: 'Tray on its supports',
  fields: {
    planned: measured('#planned-span', 'Planned span', 'ft', { optional: true }),
    // With every tray of the project, each has its own weight.
    weight: { ...measured('#cableWeightPerFt', 'Cable weight', 'lb/ft', { digits: 2 }), get optional() { return everyTray('modeSchedule'); } },
    everyTray: { input: '#modeSchedule', label: 'Every tray of the project' },
    other: measured('#other-load', 'Snow, ice or other load', 'lb/ft', { optional: true }),
    loadClass: { input: '#loadClass', label: 'Load class', text: value => `${value}` },
  },
  draw(values, { width }) {
    const rated = NEMA_LOAD_CLASSES[values.loadClass.value];
    const all = values.everyTray?.value === true;
    const load = all ? 0 : values.weight.num(0) + values.other.num(0);
    const longest = load > 0 && rated ? attempt(() => calcMaxSpan(load, values.loadClass.value).maxSpan) : null;
    const share = value => (rated ? value / rated.ratedLoad : 0);
    const side = traySideView({ x: 0, y: 0, width, height: SIDE_VIEW_HEIGHT + 20 }, {
      span: values.planned.number === null && values.planned.state === 'ok' ? null : values.planned,
      longest: longest ? { feet: longest, text: `Longest allowed ${formatMeasure(longest, 'ft', { digits: 1 })}` } : null,
      loads: [
        all ? { field: 'everyTray', text: FROM_SCHEDULE, share: 0.4 } : { field: 'weight', text: weightText('Cables', values.weight), share: share(values.weight.num(0)) },
        values.other.number ? { field: 'other', text: weightText('Snow, ice, other', values.other), share: share(values.other.num(0)) } : null,
      ],
      support: rated ? { field: 'loadClass', text: `Class ${values.loadClass.value}: ${formatMeasure(rated.ratedLoad, 'lb/ft', { digits: 0 })}` } : null,
    });
    return {
      height: SIDE_VIEW_HEIGHT + 20, parts: side,
      description: `Tray of class ${values.loadClass.value} with ${all ? 'its own cables' : `cables of ${values.weight.text}`}${values.planned.number === null ? '' : ` on supports ${values.planned.text} apart`}${longest ? `. The longest span allowed is ${formatMeasure(longest, 'ft', { digits: 1 })}` : ''}`,
    };
  },
};

// ---------------------------------------------------------------- Load Combinations

/** What the support takes, in shorter and shorter words. */
function holds(values) {
  const [down, side, unit] = [bare(values.down), bare(values.side), unitLabel('lbf/ft').replace('lbf', 'lb')];
  return [`Holds ${down} down, ${side} sideways (${unit})`, `Holds ${down} and ${side} ${unit}`, `${down} / ${side} ${unit}`];
}

export const combinationsSketch = {
  title: 'The tray and what acts on it',
  fields: {
    speed: measured('#wind-speed', 'Wind speed', 'mph'),
    sds: { input: '#sds', label: 'SDS', unit: 'g' },
    height: measured('#height', 'Tray height', 'ft'),
    roof: measured('#building-height', 'Roof height', 'ft'),
    width: measured('#tray-width', 'Tray width', 'in'),
    span: measured('#span-length', 'Span', 'ft'),
    tray: { ...measured('#tray-weight', 'Tray weight', 'lb/ft'), get optional() { return everyTray('mode-schedule'); } },
    cables: { ...measured('#cable-weight', 'Cable load', 'lb/ft'), get optional() { return everyTray('mode-schedule'); } },
    everyTray: { input: '#mode-schedule', label: 'Every tray of the project' },
    snow: measured('#snow-load', 'Snow load', 'lbf/ft', { optional: true }),
    cover: { input: '#cover-condition', label: 'Cover' },
    fill: { input: '#fill-level', label: 'Fill' },
    down: measured('#vert-capacity', 'Capacity down', 'lbf/ft', { optional: true }),
    side: measured('#lat-capacity', 'Capacity sideways', 'lbf/ft', { optional: true }),
  },
  draw(values, { width }) {
    const dead = values.tray.num(0) + values.cables.num(0);
    const views = trayViewsLayout(width, [
      { height: END_VIEW_HEIGHT, draw: box => trayEndView(box, {
        height: values.height, trayWidth: values.width, roof: values.roof, wind: values.speed, shake: values.sds, cover: values.cover, fillField: 'fill', fill: FILL[values.fill.value] ?? 0.45,
      }) },
      { height: SIDE_VIEW_HEIGHT, draw: box => traySideView(box, {
        span: values.span,
        loads: [
          values.everyTray?.value === true ? { field: 'everyTray', text: FROM_SCHEDULE, share: 0.4 } : { field: 'cables', text: weightText('Tray and cables', { text: formatMeasure(dead, 'lb/ft', { digits: 1 }) }), share: dead / 100 },
          values.snow.number ? { field: 'snow', text: weightText('Snow', values.snow), share: values.snow.num(0) / 100 } : null,
        ],
        support: values.down.number !== null || values.side.number !== null
          ? { field: values.down.number !== null ? 'down' : 'side', text: holds(values) }
          : { field: 'down', text: 'Capacity not entered' },
      }) },
    ]);
    return { ...views, description: `Tray ${values.height.text} high, roof at ${values.roof.text}, wind ${values.speed.text}, spectral acceleration ${values.sds.text}, supports ${values.span.text} apart` };
  },
};
