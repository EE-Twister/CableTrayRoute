// @ts-check
/** What stands above the MCC drawing: does it fit, what is still open, and how much height each section has left. */
import { buildAnswer, countOf, withUnit } from '../../analysis/answerModel.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { stackedBarsHtml } from '../components/stackedBars.mjs';

/** @typedef {{ severity: string, message: string, kind?: string, field?: string, sectionId?: string, bucketId?: string }} MccMessage */

/** @param {number} value */
const inches = value => withUnit(Number(value.toFixed(1)), 'in');
const heightOf = section => section.buckets.reduce((sum, bucket) => sum + (Number(bucket.heightIn) || 0), 0);
const nameOf = bucket => bucket.equipmentTag || bucket.loadTag || bucket.label || 'Bucket';
/** The gaps that a buyer needs filled, but that don't change the drawing. @param {MccMessage} message */
export const isForPurchase = message => message.kind === 'purchase';

/** @param {any} lineup normalized */
export function sectionHeights(lineup) {
  const room = lineup.usableBucketHeightIn;
  return lineup.sections.map(section => {
    const used = heightOf(section);
    const spare = section.buckets.filter(bucket => ['spare', 'space'].includes(bucket.status)).reduce((sum, bucket) => sum + (Number(bucket.heightIn) || 0), 0);
    return { id: section.id, name: section.name, used, spare, room, free: room - used, buckets: section.buckets };
  });
}

/** @param {any} lineup @param {MccMessage[]} messages @returns {import('../../analysis/answerModel.mjs').AnswerInput} */
export function describeMcc(lineup, messages) {
  const sections = sectionHeights(lineup);
  if (!sections.length) return { status: 'na', headline: `${lineup.tag} has no section yet.`, meaning: 'Add a section, then its buckets.' };
  if (!sections.some(section => section.buckets.length)) {
    return {
      status: 'na', label: 'No buckets yet', headline: `${lineup.tag} has ${countOf(sections.length, 'sections')} and no buckets yet, so nothing was checked.`,
      meaning: 'The buckets can be built from the loads that the Load List feeds from this MCC, or added one by one in each section.',
      next: [{ label: 'Build from Load List', action: 'build' }],
    };
  }
  const errors = messages.filter(message => message.severity === 'error');
  const layout = messages.filter(message => message.severity !== 'error' && !isForPurchase(message));
  const buying = messages.filter(isForPurchase);
  const over = sections.filter(section => section.free < -0.001);
  const [roomiest] = [...sections].sort((a, b) => b.free - a.free);
  const fullest = [...sections].sort((a, b) => a.free - b.free)[0];
  return {
    status: errors.length ? 'fail' : layout.length ? 'warn' : 'pass',
    label: errors.length ? countOf(errors.length, 'faults') : layout.length ? 'Look at this' : 'Fits',
    headline: over.length
      ? `${over[0].name} is over its bucket height by ${inches(-over[0].free)}.`
      : errors.length ? errors[0].message
        : `${lineup.tag} fits in ${countOf(sections.length, 'sections')}. ${roomiest.free > 0.001 ? `${roomiest.name} has the most room left, ${inches(roomiest.free)}.` : 'No section has room left.'}`,
    measures: [{ label: `Bucket height in ${fullest.name}`, value: fullest.used, unit: 'in', max: fullest.room, limitName: 'room', warnAt: 1 }],
    meaning: `This checks bucket heights, wireways, device sizes and the fault current against the rating that is entered. ${layout.length ? `${countOf(layout.length, 'points')} on the layout and ratings need a look. ` : ''}${buying.length ? `${countOf(buying.length, 'values')} are still open before purchase.` : 'Nothing is open before purchase.'}`,
    next: buying.length || layout.length || errors.length ? [{ label: 'See the list', action: 'checks' }] : [],
  };
}

/** @param {any} lineup */
export function sectionBarsHtml(lineup) {
  return stackedBarsHtml(sectionHeights(lineup).map(section => ({
    label: section.name,
    parts: [
      ...section.buckets.filter(bucket => !['spare', 'space'].includes(bucket.status)).map(bucket => ({ name: nameOf(bucket), value: Number(bucket.heightIn) || 0, text: nameOf(bucket) })),
      ...(section.spare > 0 ? [{ name: 'Spares and spaces', value: section.spare, text: 'Spare', tone: /** @type {'rest'} */ ('rest') }] : []),
    ],
    limit: section.room, limitText: `Room for buckets ${inches(section.room)}`,
    valueText: `${inches(Number(section.used.toFixed(1)))} of ${inches(section.room)}`,
    status: /** @type {any} */ (section.free < -0.001 ? 'fail' : section.used > 0 ? 'pass' : 'info'),
    statusText: section.free < -0.001 ? `Over by ${inches(-section.free)}` : section.free < 0.001 ? 'Full' : `Free: ${inches(section.free)}`,
  })), { label: 'Bucket height used in each section', partText: true, legend: false });
}

const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });

/** The input a message is about, as the page marks its inputs. @param {MccMessage} message */
function fieldOf(message) {
  if (message.bucketId) return document.querySelector(`[data-bucket-id="${message.bucketId}"]`);
  const [group, key] = String(message.field || '').split('.');
  return key ? document.querySelector(`[data-mcc-${group}-field="${key}"]`) : group ? document.querySelector(`[data-mcc-lineup-field="${group}"]`) : null;
}

/** Opens what the input is folded into and goes there. @param {MccMessage} message @param {(id: string) => void} selectBucket */
function goTo(message, selectBucket) {
  if (message.bucketId) { selectBucket(message.bucketId); return; }
  const field = fieldOf(message);
  for (let parent = field?.parentElement; parent; parent = parent.parentElement) if (parent.tagName === 'DETAILS') /** @type {any} */ (parent).open = true;
  field?.scrollIntoView?.({ block: 'center' });
  /** @type {any} */ (field)?.focus?.();
}

/** The checks in two groups: what matters for the layout, and what a buyer still needs. @param {any} list @param {MccMessage[]} messages @param {(id: string) => void} selectBucket */
export function renderChecks(list, messages, selectBucket) {
  const group = (title, items, folded) => {
    const item = el('li', '', 'mcc-check-group');
    const box = document.createElement(folded ? 'details' : 'div');
    box.append(el(folded ? 'summary' : 'strong', `${title} (${items.length})`));
    const inner = el('ul', '', 'mcc-check-group__list');
    items.forEach(message => {
      const line = el('li', `${message.message} `, message.severity === 'error' ? 'mcc-validation-error' : isForPurchase(message) ? 'mcc-validation-note' : 'mcc-validation-warning');
      if (message.bucketId || fieldOf(message)) {
        const button = el('button', message.bucketId ? 'Go to the bucket' : 'Go to the field', 'btn btn-sm');
        /** @type {any} */ (button).type = 'button';
        button.addEventListener('click', () => goTo(message, selectBucket));
        line.append(button);
      }
      inner.append(line);
    });
    box.append(inner);
    item.append(box);
    return item;
  };
  const buying = messages.filter(isForPurchase);
  const layout = messages.filter(message => !isForPurchase(message)).sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'));
  list.replaceChildren(
    layout.length ? group('Layout and ratings', layout, false) : el('li', 'Lineup layout checks passed.', 'mcc-validation-ok'),
    ...(buying.length ? [group('Needed before purchase', buying, true)] : []));
}

/** @param {any} lineup normalized @param {MccMessage[]} messages */
export function renderMccInsights(lineup, messages) {
  renderAnswer(document.getElementById('mcc-answer'), buildAnswer(describeMcc(lineup, messages)), {
    onAction: action => (action === 'build' ? document.getElementById('build-mcc-from-loads')?.click() : document.getElementById('mcc-validation-list')?.scrollIntoView?.({ block: 'center' })),
  });
  const bars = document.getElementById('mcc-section-bars');
  if (bars) bars.innerHTML = sectionBarsHtml(lineup);
  const example = document.getElementById('mcc-example-note');
  if (example) example.hidden = !lineup.example;
}

/** What the sync did, read back from the project. @param {any[]} lineups @param {any[]} equipment the Equipment List after the write */
export function syncInWords(lineups, equipment) {
  const known = new Set(equipment.flatMap(item => [item?.tag, item?.ref, item?.id]).map(value => String(value ?? '').trim()).filter(Boolean));
  const linked = lineups.filter(lineup => String(lineup.equipmentTag || '').trim());
  const stored = linked.filter(lineup => known.has(String(lineup.equipmentTag).trim()));
  const left = lineups.filter(lineup => !linked.includes(lineup));
  return [
    `Synced ${stored.length} MCC lineup${stored.length === 1 ? '' : 's'} to the Equipment List.`,
    stored.length < linked.length ? `${linked.filter(lineup => !stored.includes(lineup)).map(lineup => lineup.tag).join(', ')} couldn’t be stored. Open or create a project first.` : '',
    left.length ? `${left.map(lineup => lineup.tag).join(', ')} ${left.length === 1 ? 'was' : 'were'} left out, because the Equipment Tag is empty.` : '',
  ].filter(Boolean).join(' ');
}
