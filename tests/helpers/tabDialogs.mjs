/**
 * Enough of a DOM for src/components/modal.js inside a browserTabs.mjs tab, so
 * a test can press the buttons a user would. Load it in the tab, then:
 *   const answered = answerDialogs([['Save your changes first?', 'Cancel'], ...]);
 * Each dialog that opens must be the next one listed; `answered` collects the
 * text each one showed.
 */
class TabElement {
  constructor(tagName) {
    Object.assign(this, { tagName: tagName.toUpperCase(), children: [], parentElement: null, dataset: {}, style: {}, attributes: {}, listeners: {}, ownText: '', className: '', value: '' });
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    this.ownerDocument = document;
  }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(' '); }
  set textContent(text) { this.ownText = String(text); this.children = []; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  removeEventListener(type, listener) { this.listeners[type] = (this.listeners[type] || []).filter(entry => entry !== listener); }
  click() { if (!this.disabled) (this.listeners.click || []).forEach(listener => listener({ target: this, preventDefault() {} })); }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  appendChild(node) { node.remove(); node.parentElement = this; this.children.push(node); return node; }
  before(node) {
    node.remove();
    node.parentElement = this.parentElement;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 0, node);
  }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(node => node !== this);
    this.parentElement = null;
  }
  focus() {}
  select() {}
  closest() { return this.parentElement; }
  contains(node) { return this.all().includes(node); }
  all() { return [this, ...this.children.flatMap(child => child.all())]; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}

/** @param {Array<[string, string] | [string, string, string]>} script Title, button, and text to type first. */
export function answerDialogs(script) {
  globalThis.HTMLElement = TabElement;
  const body = new TabElement('body');
  const answered = [];
  document.body = body;
  document.createElement = tag => new TabElement(tag);
  document.getElementById = id => body.all().find(node => node.id === id) ?? null;
  body.appendChild = node => {
    TabElement.prototype.appendChild.call(body, node);
    const title = node.all().find(child => child.className === 'modal-title')?.textContent;
    if (!title) return node;
    const [expected, button, typed] = script.shift() || [];
    if (title !== expected) throw new Error(`Dialog "${title}" opened; expected ${expected ? `"${expected}"` : 'none'}.`);
    answered.push(node.textContent);
    // The page adds the last parts of the dialog after it is in the document.
    setTimeout(() => {
      if (typed !== undefined) {
        const input = node.all().find(child => child.tagName === 'INPUT');
        input.value = typed;
        (input.listeners.input || []).forEach(listener => listener({ target: input }));
      }
      const target = node.all().find(child => child.tagName === 'BUTTON' && child.textContent.trim() === button);
      if (!target) throw new Error(`Dialog "${title}" has no button "${button}".`);
      target.click();
    }, 0);
    return node;
  };
  return answered;
}
