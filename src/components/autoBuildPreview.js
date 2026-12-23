/** What Auto-Build would add, shown before anything is written: the counts, and each cable whose length nobody measured. */
import { openModal } from './modal.js';

const list = (host, texts) => {
  const items = document.createElement('ul');
  texts.forEach(text => { const item = document.createElement('li'); item.textContent = text; items.append(item); });
  host.append(items);
};

/** Cables of the build whose length is a stand-in, because one end has no coordinates. */
export const assumedLengthCables = (cables = []) => cables.filter(cable => Number(cable?.length_assumed_ft) > 0 && Number(cable.length_assumed_ft) === Number(cable.length));

/** @param {any} automation from buildMinimalDesignAutomation @param {string} summary the counts in words @returns {Promise<boolean>} */
export async function confirmAutoBuild(automation, summary) {
  const assumed = assumedLengthCables(automation.next.cables);
  const accepted = await openModal({
    title: 'Build the missing records?',
    description: `Auto-Build would add ${summary}. Nothing you entered is changed, only empty cells are filled.`,
    primaryText: 'Build them',
    secondaryText: 'Cancel',
    render: body => {
      if (assumed.length) {
        const note = document.createElement('p');
        note.innerHTML = '<strong></strong>';
        note.firstChild.textContent = `${assumed.length} cable${assumed.length === 1 ? ' gets' : 's get'} an assumed length of ${assumed[0].length} ft, because the equipment has no coordinates. Voltage drop, cost and pull cards use that length until you type the real one.`;
        body.append(note);
        list(body, [...assumed.slice(0, 8).map(cable => cable.tag), ...(assumed.length > 8 ? [`and ${assumed.length - 8} more`] : [])]);
      }
      const more = [...(automation.summary.assumptions || []), ...(automation.summary.warnings || [])];
      if (more.length) {
        const details = document.createElement('details');
        const head = document.createElement('summary');
        head.textContent = 'What it assumes';
        details.append(head);
        list(details, more);
        body.append(details);
      }
    },
    onSubmit: () => true
  });
  return accepted === true;
}
