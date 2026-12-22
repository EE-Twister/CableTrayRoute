// The dialog that edits the One-Line title block (drawn by canvasOverlayView.mjs).

const FIELDS = [
  ['projectName', 'Project Name'],
  ['drawingNumber', 'Drawing Number'],
  ['revision', 'Revision'],
  ['revDate', 'Date'],
  ['drawnBy', 'Drawn By'],
  ['checkedBy', 'Checked By'],
  ['company', 'Company'],
  ['peStamp', 'PE Stamp / Seal Note'],
];

/**
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => Promise<any>,
 *   values: Record<string, string>,
 *   onSave: (values: Record<string, string>) => void
 * }} deps
 */
export async function openTitleBlockDialog({ doc, openModal, values, onSave }) {
  const inputs = new Map();
  const saved = await openModal({
    title: 'Title Block',
    primaryText: 'Save',
    secondaryText: 'Cancel',
    render(container, controller) {
      const form = doc.createElement('form');
      form.className = 'title-block-modal-form';
      FIELDS.forEach(([key, label]) => {
        const row = doc.createElement('label');
        row.textContent = label;
        const input = doc.createElement('input');
        input.type = 'text';
        input.value = values[key] || '';
        inputs.set(key, input);
        row.appendChild(input);
        form.appendChild(row);
      });
      container.appendChild(form);
      controller?.registerForm?.(form);
      controller?.setInitialFocus?.(inputs.get(FIELDS[0][0]));
    },
    onSubmit: () => true
  });
  if (!saved) return;
  onSave({ ...values, ...Object.fromEntries([...inputs].map(([key, input]) => [key, input.value.trim()])) });
}
