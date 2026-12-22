// The question about cable lengths an earlier version took from the screen.
// Which cables are listed, and the wording, are in pixelCableLengths.mjs.

/**
 * @param {(options: Record<string, any>) => Promise<any>} openModal
 * @param {string} question
 * @returns {Promise<'blank' | 'keep' | null>} null when the person decides later
 */
export function askAboutPixelLengths(openModal, question) {
  return openModal({
    title: 'Blank these cable lengths?',
    description: question,
    primaryText: 'Blank Lengths',
    secondaryText: 'Decide Later',
    onSubmit: () => 'blank',
    render: (container, controller) => {
      const keep = container.ownerDocument.createElement('button');
      keep.type = 'button';
      keep.className = 'btn';
      keep.textContent = 'Keep Lengths';
      keep.addEventListener('click', () => controller.close('keep'));
      container.appendChild(keep);
    }
  });
}
