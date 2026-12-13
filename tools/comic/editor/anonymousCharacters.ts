import { randomUUID } from 'node:crypto';
import type { EditorResponse } from './app';
import type { AnonymousCharacterJobs, AnonymousDraft } from './anonymousCharacterJobs';
import { ANONYMOUS_STANCES, anonymousFormState, anonymousImageUrl, listAnonymousCharacters, type AnonymousCharacter } from './anonymousLibrary';
import { PanelError } from './panelEditor';
import { escape, page } from './views';

export const ANONYMOUS_BASE = '/anonymous-characters';
const FORM = `${ANONYMOUS_BASE}/new`;
export const ANONYMOUS_SCRIPT_URL = '/assets/anonymous-characters.js';
const galleryLink = `<p><a href="${ANONYMOUS_BASE}">← Anonymous Characters</a></p>`;
const script = `<script src="${ANONYMOUS_SCRIPT_URL}" defer></script>`;
const warning = 'Generating will overwrite the existing artwork for this identifier.';

export const ANONYMOUS_SCRIPT = `(function () {
  if (document.querySelector('[data-anonymous-generating]')) {
    setTimeout(function () { location.reload(); }, 2500);
    return;
  }
  const form = document.querySelector('[data-revisions]');
  if (!form) return;
  const revisions = JSON.parse(form.dataset.revisions);
  const { identifier, revision, overwrite } = form.elements;
  const warning = form.querySelector('[data-overwrite-warning]');
  function update() {
    const key = identifier.value.trim().toLowerCase();
    const next = Object.hasOwn(revisions, key) ? revisions[key] : '';
    if (revision.value !== next) overwrite.checked = false;
    revision.value = next;
    warning.hidden = !next;
    overwrite.required = !!next;
  }
  identifier.addEventListener('input', update);
  update();
})();`;

function pairPreview(pair: AnonymousCharacter): string {
  return `<div class="numbers">${ANONYMOUS_STANCES.map(stance => {
    const label = stance === 'stand' ? 'Standing' : 'Sitting';
    return `<div><h3>${label}</h3><img src="${anonymousImageUrl(pair[stance])}" alt="${escape(pair.identifier)} ${label.toLowerCase()}" data-zoom></div>`;
  }).join('')}</div>`;
}

export function anonymousGallery(root: string): string {
  let characters: AnonymousCharacter[];
  try { characters = listAnonymousCharacters(root); }
  catch (error) {
    return `<p><a href="/">← Image Creator</a></p><h1>Anonymous Characters</h1><p role="alert">${escape((error as Error).message)}</p>`;
  }
  return `<p><a href="/">← Image Creator</a></p><h1>Anonymous Characters</h1><p><a href="${FORM}" role="button">Add New</a></p>`
    + (characters.length
      ? `<div class="catalog">${characters.map(pair => `<article><h2>${escape(pair.identifier)}</h2>${pairPreview(pair)}</article>`).join('')}</div>`
      : '<p>No anonymous characters yet.</p>');
}

function formView(root: string, draft?: AnonymousDraft, message = '', saved = false): string {
  const identifier = draft?.identifier ?? '';
  let state: ReturnType<typeof anonymousFormState> = { revisions: {}, revision: '', pair: undefined };
  try { state = anonymousFormState(root, identifier); }
  catch (error) { message ||= (error as Error).message; }
  const { revisions, revision, pair } = state;
  return `${galleryLink}<h1>Generate anonymous character</h1>`
    + (saved && pair ? '<p role="status">Saved standing and sitting cutouts.</p>' : '')
    + (message ? `<p role="alert">${escape(message)}</p>` : '')
    + `<section><form class="prompt-panel" method="post" action="${FORM}" data-revisions="${escape(JSON.stringify(revisions))}">`
    + `<input type="hidden" name="request" value="${randomUUID()}"><input type="hidden" name="revision" value="${revision}">`
    + `<label>Identifier <input name="identifier" value="${escape(identifier)}" maxlength="64" required></label>`
    + `<p class="hint">Use letters, numbers, underscores or hyphens. Start with a letter or number.</p>`
    + `<label>Generation prompt <textarea name="prompt" required>\n${escape(draft?.prompt ?? '')}</textarea></label>`
    + `<div data-overwrite-warning${revision ? '' : ' hidden'}><p role="alert">${warning}</p><div class="row"><label><input type="checkbox" name="overwrite" value="yes"${revision ? ' required' : ''}> Confirm overwrite</label></div></div>`
    + '<button>Generate</button></form></section>'
    + (pair ? `<section aria-label="Saved cutouts">${pairPreview(pair)}</section>` : '') + script;
}

export function routeAnonymousCharacters(jobs: AnonymousCharacterJobs, method: string, rawPath: string, body: string): EditorResponse | undefined {
  const path = rawPath.split('?')[0];
  const html = (status: number, content: string): EditorResponse =>
    ({ status, type: 'text/html; charset=utf-8', body: page('Anonymous Characters', content) });
  const read = method === 'GET' || method === 'HEAD';
  if (read && path === FORM) return html(200, formView(jobs.root));
  if (method === 'POST' && path === FORM) {
    const form = new URLSearchParams(body);
    const draft = { identifier: form.get('identifier') ?? '', prompt: form.get('prompt') ?? '', request: form.get('request') ?? '' };
    try {
      const job = jobs.start(draft, form.get('revision') ?? '', form.get('overwrite') === 'yes');
      return { status: 303, type: 'text/plain', body: '', location: `${ANONYMOUS_BASE}/jobs/${job.request}` };
    } catch (error) {
      return html(error instanceof PanelError ? error.status : 409, formView(jobs.root, draft, (error as Error).message));
    }
  }
  const match = /^\/anonymous-characters\/jobs\/([0-9a-f-]+)$/.exec(path);
  if (!read || !match) return;
  const job = jobs.get(match[1]);
  if (!job) return html(404, `${galleryLink}<p role="alert">Generation job not found. Open <a href="${FORM}">Add New</a> to generate again.</p>`);
  if (job.state === 'running') return html(200, `${galleryLink}<h1>Generating anonymous character</h1><p role="status" data-anonymous-generating>Generating standing and sitting cutouts for ${escape(job.identifier)}.</p><a href="${path}">Check progress</a>${script}`);
  return html(200, formView(jobs.root, job, job.error, job.state === 'succeeded'));
}
