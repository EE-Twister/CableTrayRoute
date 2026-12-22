// Share on the One-Line: a file, a link that holds the project, or a secret
// GitHub gist. The first two send nothing anywhere. A gist is posted only after
// the person has read what it will show and to whom, and the GitHub token is
// used for that one request and never stored.

const GIST_API = 'https://api.github.com/gists';

const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

/**
 * What a posted diagram shows, in words.
 * @param {{ sheets?: any[] }} diagram
 */
export function describeSharedDiagram(diagram) {
  const sheets = Array.isArray(diagram?.sheets) ? diagram.sheets : [];
  const components = sheets.flatMap(sheet => sheet.components || []);
  const images = sheets.filter(sheet => sheet.backgroundImage).length;
  return `${count(sheets.length, 'sheet')} with ${count(components.length, 'component')}${images ? ` and ${count(images, 'background image')}` : ''}, `
    + 'including names, tags, ratings, notes, cable data and any study results stored on them';
}

/** The request GitHub gets. `public: false` makes the gist secret: unlisted, not private. */
export function buildGistRequest(diagram, token) {
  return {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      public: false,
      description: 'One-line diagram from CableTrayRoute',
      files: { 'oneline.json': { content: JSON.stringify(diagram, null, 2) } }
    })
  };
}

/** @param {number} status */
export function gistFailureMessage(status) {
  if (status === 401) return 'GitHub did not accept the token. Nothing was posted.';
  if (status === 403 || status === 404) return 'The token may not create gists. Give it the gist permission. Nothing was posted.';
  if (status === 422) return 'GitHub did not accept the diagram; it may be too large for a gist. Nothing was posted.';
  return `GitHub answered with an error (${status}). Nothing was posted.`;
}

const CHOICES = Object.freeze([
  { value: 'file', label: 'Download a file', hint: 'Send it yourself, by email for example. It opens with File, Import JSON. Nothing is posted.', action: 'Download File' },
  { value: 'link', label: 'Make a project link', hint: 'The link holds the whole project, not only the diagram. Nothing is posted; whoever has the link can open a copy.', action: 'Make Link' },
  { value: 'gist', label: 'Post to GitHub as a secret gist', hint: 'Sends the diagram to GitHub.', action: 'Post to GitHub' }
]);

/**
 * Whether this site lets the page talk to GitHub. The live site and the
 * self-hosted server send a content security policy that does not, so there a
 * gist could only fail, after the person had typed a token.
 * @param {string | null | undefined} policy the page's Content-Security-Policy header
 */
export function policyAllowsGitHub(policy) {
  if (!policy) return true;
  const directives = new Map(policy.split(';').map(part => part.trim().split(/\s+/)).filter(([name]) => name).map(([name, ...sources]) => [name.toLowerCase(), sources]));
  const sources = directives.get('connect-src') || directives.get('default-src');
  return !sources || sources.some(source => ['*', 'https:', 'https://api.github.com', 'https://*.github.com'].includes(source));
}

async function canPostToGitHub(request, pageUrl) {
  try {
    return policyAllowsGitHub((await request(pageUrl, { method: 'HEAD' })).headers.get('content-security-policy'));
  } catch {
    return true; // opened from a file: there is no header to read
  }
}

function element(doc, tag, props = {}, ...children) {
  const node = Object.assign(doc.createElement(tag), props);
  node.append(...children);
  return node;
}

function gistFields(doc, diagram) {
  const token = element(doc, 'input', { type: 'password', name: 'gistToken', autocomplete: 'off', spellcheck: false });
  const agree = element(doc, 'input', { type: 'checkbox', name: 'gistAgree' });
  const problem = element(doc, 'p', { className: 'error-message', hidden: true });
  problem.setAttribute('role', 'alert');
  const panel = element(doc, 'div', { hidden: true },
    element(doc, 'p', { textContent: `GitHub will hold ${describeSharedDiagram(diagram)}. A secret gist is not listed or searchable, but it is not private: anyone who gets the link can read it without signing in, and it stays online until you delete it at gist.github.com.` }),
    element(doc, 'label', { className: 'modal-form-field' }, 'GitHub personal access token with the gist permission', token),
    element(doc, 'p', { className: 'field-hint', textContent: 'Used for this one post and not stored. Earlier versions stored the token and posted public gists: delete those on GitHub, and revoke a token you no longer need.' }),
    element(doc, 'label', { className: 'orphan-row-choice' }, agree, element(doc, 'span', { textContent: 'Anyone with the link may read this diagram' })),
    problem);
  return { panel, token, agree, problem };
}

/**
 * Ask how to share. Resolves to null, or to the choice, with the token for a gist.
 */
async function askHowToShare({ doc, openModal, diagram, choices }) {
  const fields = gistFields(doc, diagram);
  let chosen = choices[0];
  return openModal({
    title: 'Share Diagram',
    description: 'Choose how the other person gets it.',
    primaryText: chosen.action,
    secondaryText: 'Cancel',
    onSubmit() {
      if (chosen.value !== 'gist') return { choice: chosen.value };
      const token = fields.token.value.trim();
      const problem = !token ? 'Enter a GitHub token.' : !fields.agree.checked ? 'Confirm that anyone with the link may read the diagram.' : '';
      fields.problem.textContent = problem;
      fields.problem.hidden = !problem;
      if (problem) (token ? fields.agree : fields.token).focus?.();
      return problem ? false : { choice: 'gist', token };
    },
    render(container, controller) {
      const group = element(doc, 'fieldset', {}, element(doc, 'legend', { textContent: 'How to share' }));
      const radios = choices.map(choice => {
        const radio = element(doc, 'input', { type: 'radio', name: 'shareChoice', value: choice.value, checked: choice === chosen });
        radio.addEventListener('change', () => {
          chosen = choice;
          fields.panel.hidden = choice.value !== 'gist';
          controller?.setPrimaryText?.(choice.action);
        });
        group.append(element(doc, 'label', { className: 'orphan-row-choice' }, radio,
          element(doc, 'span', {}, element(doc, 'strong', { textContent: `${choice.label}. ` }), choice.hint)));
        return radio;
      });
      container.append(group, fields.panel);
      controller?.setInitialFocus?.(radios[0]);
      return null;
    }
  });
}

/** Show where the gist is; the clipboard can be out of reach. */
function showPosted({ doc, openModal, url }) {
  return openModal({
    title: 'Diagram Posted',
    description: 'Anyone with this link can read the diagram. Delete the gist on GitHub to take it offline.',
    primaryText: 'Close',
    secondaryText: null,
    render(container, controller) {
      const input = element(doc, 'input', { type: 'text', value: url, readOnly: true });
      container.append(element(doc, 'label', { className: 'modal-form-field' }, 'Link', input));
      controller?.setInitialFocus?.(input);
      return null;
    }
  });
}

/**
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => Promise<any>,
 *   showAlert: (title: string, message: string) => unknown,
 *   getDiagram: () => any,
 *   exportFile: () => void,
 *   copyProjectLink: () => Promise<void>,
 *   request?: typeof fetch
 * }} deps
 */
export async function shareDiagram({ doc, openModal, showAlert, getDiagram, exportFile, copyProjectLink, request = (...args) => fetch(...args) }) {
  const diagram = getDiagram();
  const gistPossible = await canPostToGitHub(request, String(doc.location?.href || '').split('#')[0]);
  const answer = await askHowToShare({ doc, openModal, diagram, choices: CHOICES.filter(choice => choice.value !== 'gist' || gistPossible) });
  if (!answer) return;
  if (answer.choice === 'file') return exportFile();
  if (answer.choice === 'link') return copyProjectLink();
  let response;
  try {
    response = await request(GIST_API, buildGistRequest(diagram, answer.token));
  } catch (error) {
    console.error('Gist request failed', error);
    return showAlert('Not Shared', 'GitHub could not be reached, so nothing was posted. Download the file and send that instead.');
  }
  if (!response.ok) return showAlert('Not Shared', gistFailureMessage(response.status));
  const { html_url: url } = await response.json();
  return showPosted({ doc, openModal, url });
}
