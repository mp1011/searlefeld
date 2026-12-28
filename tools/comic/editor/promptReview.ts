import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { escape } from './views';
import { cropScript } from './panelCrop';
import { generatedControls, generatedImagesView, type GeneratedImage } from './characterGenerated';
import { DETAIL_REFERENCE_SLOTS, emptySlotRole, PANEL_REFERENCE_SLOTS, REFERENCE_SLOTS, referenceSlot } from './referenceSlots';

export interface PromptInput { path: string; role: string; digest?: string; error?: string }
export interface PreparedPrompt {
  revision: string;
  prompt: string;
  /** The images attached to the generation call. */
  inputs: PromptInput[];
  /** Template requests only: finished panel images the run may open if it needs one (never attached for it). */
  available?: PromptInput[];
  options: Record<string, string | number | boolean>;
  destination: string;
  unresolved: string[];
  /** Missing references identified by panel prompt preparation. */
  missingReferences?: string[];
  referenceSlots?: true;
}

const types: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const within = (root: string, path: string) => {
  const rel = relative(resolve(root), resolve(path));
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
export const digest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Only images from this comic and the reference library are reviewable inputs. */
export function promptInput(root: string, comicDir: string, path: string, role: string): PromptInput {
  if (!isAbsolute(path) || !role.trim() || !types[extname(path).toLowerCase()]) throw new PanelError('Each input needs an absolute image path and a role.', 422);
  path = resolve(path);
  const base = [comicDir, join(root, 'agent_docs/comic_notes/reference_images')].find(base => within(base, path));
  if (!base) throw new PanelError('Inputs must belong to this comic or the reference library.', 422);
  const file = confined(base, path);
  if (!file || !statSync(file).isFile()) return { path, role, error: 'Image is missing or outside its allowed folder. Choose a replacement.' };
  return { path, role, digest: digest(file) };
}

export function preparedPrompt(root: string, dir: string, value: unknown, destination: string, allowNoInputs = false): PreparedPrompt {
  if (!value || typeof value !== 'object') throw new PanelError('Preparation did not return a request object.', 422);
  const v = value as Record<string, unknown>;
  if (typeof v.prompt !== 'string' || !v.prompt.trim() || v.prompt.length > 100_000 || !Array.isArray(v.inputs) || (!v.inputs.length && !allowNoInputs) || v.inputs.length > 64
    || !Array.isArray(v.unresolved) || v.unresolved.some(s => typeof s !== 'string') || !v.options || typeof v.options !== 'object' || Array.isArray(v.options)
    || Object.values(v.options).some(s => !['string', 'number', 'boolean'].includes(typeof s))) throw new PanelError('Preparation must return a full prompt, inputs, options and unresolved references.', 422);
  if (v.destination !== destination) throw new PanelError('Preparation changed the output destination.', 422);
  const inputs = v.inputs.map((input: unknown) => {
    if (!input || typeof input !== 'object') throw new PanelError('Invalid image input.', 422);
    const i = input as Record<string, unknown>;
    if (typeof i.path !== 'string' || typeof i.role !== 'string') throw new PanelError('Invalid image path or role.', 422);
    return promptInput(root, dir, i.path, i.role);
  });
  const available = Array.isArray(v.available) ? v.available.map((input: unknown) => {
    const i = input as Record<string, unknown> | null;
    if (!i || typeof i.path !== 'string' || typeof i.role !== 'string') throw new PanelError('Invalid available image.', 422);
    return promptInput(root, dir, i.path, i.role);
  }) : undefined;
  return { revision: randomUUID(), prompt: v.prompt, inputs, ...(available ? { available } : {}), options: v.options as PreparedPrompt['options'], destination, unresolved: v.unresolved as string[] };
}

/** Catalog paths explicitly by panel, so preparation resolves references in this comic. */
export function panelImageCatalog(dir: string): { panel: number; path: string }[] {
  return readdirSync(dir).filter(name => /^\d+_/.test(name) && types[extname(name).toLowerCase()])
    .map(name => ({ panel: Number(name.split('_')[0]) + 1, path: join(dir, name) }));
}

export function preparationPrompt(instructions: string, destination: string, output: string, catalog: ReturnType<typeof panelImageCatalog>, inputs: Pick<PromptInput, 'path' | 'role'>[]): string {
  return [
    'PREPARE IMAGE REQUEST ONLY. Do not generate, edit, or publish any images. Do not invoke image generation. Inspect the scene, references and relevant image guidance, fully specify the final image-tool prompt, write the JSON below, then stop.',
    'The user will review your result before a separate generation run. Resolve every visual instruction now, including style, preservation, requested edits, placement, references and output requirements. The prompt must be the full text to pass to the image tool, not instructions for a later agent to design a prompt.',
    'List EVERY image the tool will receive as an ordered absolute path and role. Include the edit target, identity/expression/scale references and guides. Use only this comic and its reference library. Replace cross-panel references with specific absolute paths from the current comic. If a reference is missing or several panel/stage images could fit, put the question and choices in unresolved; do not silently guess. A user must resolve these before generation.',
    `Current comic panel images: ${JSON.stringify(catalog)}`,
    `Known image inputs (inspect and complete this list): ${JSON.stringify(inputs)}`,
    `Source instructions to resolve:\n${instructions}`,
    `Write ONLY the prepared request JSON to ${JSON.stringify(output)} with this shape:`,
    JSON.stringify({ prompt: 'Complete final image-tool prompt, including preservation and output requirements', inputs: [{ path: 'absolute image path', role: 'edit target / identity reference / placement guide / etc.' }], options: {}, destination, unresolved: [] }),
    'Keep the destination exactly as supplied. Use options only for supported image-tool settings. Unresolved must be an empty array only when every reference is settled. Do not generate an image after writing this file.',
  ].join('\n\n');
}

export function reviewContents(request: PreparedPrompt): string {
  const { revision: _revision, ...contents } = request;
  return JSON.stringify(contents);
}

export function assertPromptCurrent(root: string, dir: string, request: PreparedPrompt): void {
  if (request.unresolved.length) throw new PanelError('Resolve the reference questions and save the review before generating.', 409);
  for (const input of [...request.inputs, ...(request.available ?? [])]) {
    const current = promptInput(root, dir, input.path, input.role);
    if (current.error || !input.digest || current.digest !== input.digest) throw new PanelError('An input changed or is missing. Save the review to inspect the current inputs before generating.', 409);
  }
}

/** Pixel size read from a PNG header, for showing reviewers the real dimensions of an input. */
export function pngDimensions(path: string): string {
  try {
    const head = readFileSync(path).subarray(0, 24);
    return head.toString('latin1', 1, 4) === 'PNG' ? `${head.readUInt32BE(16)}x${head.readUInt32BE(20)} px` : '';
  } catch { return ''; }
}

/** Uses the normal confined asset routes, including for retained temporary scene inputs. */
export function promptInputUrl(comic: string, path: string, dir: string, root: string): string {
  const fromComic = within(dir, path);
  const rel = relative(fromComic ? dir : join(root, 'agent_docs/comic_notes/reference_images'), path);
  return `/assets/${fromComic ? `comics/${encodeURIComponent(comic)}` : 'references'}/${rel.split(sep).map(encodeURIComponent).join('/')}`;
}

export const PROMPT_REVIEW_SCRIPT = cropScript + `(function () {
  var root = document.querySelector('.prompt-review-dock');
  if (!root) return;
  var tabs = root.querySelectorAll('[role=tab]');
  function show(id) {
    tabs.forEach(function (t) { t.setAttribute('aria-selected', t.getAttribute('aria-controls') === id ? 'true' : 'false'); });
    root.querySelectorAll('[role=tabpanel]').forEach(function (p) { p.hidden = p.id !== id; });
  }
  tabs.forEach(function (t) { t.addEventListener('click', function () { show(t.getAttribute('aria-controls')); }); });
  if (tabs.length) show(tabs[0].getAttribute('aria-controls'));
  var slotButtons = root.querySelectorAll('[data-reference-slot]');
  var slotItems = root.querySelectorAll('[data-reference-item]');
  slotButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var slot = button.getAttribute('data-reference-slot');
      slotItems.forEach(function (item) { item.hidden = item.getAttribute('data-reference-item') !== slot; });
      slotButtons.forEach(function (other) { other.setAttribute('aria-pressed', other === button ? 'true' : 'false'); });
    });
  });
  var targets = root.querySelectorAll('[data-image-toggle-target]');
  root.querySelectorAll('[data-show-image]').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.getAttribute('data-show-image');
      targets.forEach(function (t) { t.hidden = t.id !== id; });
      root.querySelectorAll('[data-show-image]').forEach(function (o) { o.setAttribute('aria-pressed', o === b ? 'true' : 'false'); });
    });
  });
  if (targets.length) targets.forEach(function (t) { t.hidden = t.id !== 'generated-image'; });
  var copy = root.querySelector('[data-copy-prompt]');
  if (copy) copy.addEventListener('click', function () {
    var box = root.querySelector('textarea[name=prompt]');
    if (box && navigator.clipboard) navigator.clipboard.writeText(box.value).then(function () { copy.textContent = 'Copied'; });
  });
})();`;

const DOCK_CSS = '<style>.prompt-review-dock .tabpanel{flex:1;min-height:0;overflow:auto}.prompt-review-dock .tabpanel textarea[name=prompt]{width:100%;min-height:12rem;box-sizing:border-box}.prompt-review-dock [role=tab][aria-selected=true]{font-weight:bold;border-bottom:2px solid #333}.prompt-review-dock .dockbar{display:flex;gap:8px;flex-wrap:wrap}</style>';

export function promptReviewView(request: PreparedPrompt, comic: string, root: string, dir: string, message = '', opts: { action?: string; panel?: number; submit?: boolean; layout?: 'docked'; image?: string; generated?: GeneratedImage; jobId?: string; effectiveRequest?: PreparedPrompt; warning?: string; ratioWarning?: string; fixedInputs?: boolean } = {}): string {
  const action = opts.action ?? `/jobs/${encodeURIComponent(comic)}/prompt`;
  const input = (i: number, path = '', role = '', label?: string) => `<fieldset><legend>${label ?? `${request.available ? 'Attached image' : 'Input'} ${i + 1}`}</legend><label>Absolute image path <input name="path" value="${escape(path)}" size="90"></label><label>Role <input name="role" value="${escape(role)}" size="50"></label></fieldset>`;
  const previews = request.inputs.map(item => opts.effectiveRequest && !opts.effectiveRequest.inputs.includes(item) ? '<p>Image is missing and will be skipped.</p>'
    : item.error ? `<p role="alert">${escape(item.error)}</p>`
    : `<img src="${escape(promptInputUrl(comic, item.path, dir, root))}?v=${item.digest}" alt="${escape(item.role)}" data-zoom style="max-width:100%;max-height:22rem"><small>${escape(pngDimensions(item.path))}</small>`);
  const inputItems = request.inputs.map((item, i) => input(i, item.path, item.role) + previews[i]);
  const addRows = [input(request.inputs.length), input(request.inputs.length + 1)];
  const availableImages = (opts.effectiveRequest ?? request).available;
  const available = availableImages ? `<h3>Available panel images (not attached; the run opens one only if it needs it)</h3>${availableImages.map(item => `<figure><img src="${escape(promptInputUrl(comic, item.path, dir, root))}?v=${item.digest}" alt="${escape(item.role)}" data-zoom style="max-width:12rem;max-height:10rem"><figcaption>${escape(item.role)}</figcaption></figure>`).join('')}` : '';
  const options = `<label>Generation options (JSON)<textarea name="options" rows="4">${escape(JSON.stringify(request.options, null, 2))}</textarea></label><p>Output: ${escape(request.destination)}</p><label>Unresolved references (one per line; resolve each question using the prompt and input fields, then clear it)<textarea name="unresolved" rows="4">${escape(request.unresolved.join('\n'))}</textarea></label>`;
  const blocked = request.unresolved.length || (opts.effectiveRequest ?? request).inputs.some(i => i.error);
  const status = (opts.ratioWarning ? `<p role="status">${escape(opts.ratioWarning)}</p>` : '') + (message ? `<p role="status">${escape(message)}</p>` : '')
    + (opts.warning ? `<p role="alert">${escape(opts.warning)}</p>` : '');
  const revision = `<input type="hidden" name="revision" value="${escape(request.revision)}">`
    + (opts.panel === undefined ? '' : `<input type="hidden" name="panel" value="${opts.panel}">`);
  if (opts.fixedInputs) {
    const references = request.inputs.map(({ role }, i) =>
      `<figure>${previews[i]}<figcaption>${i + 1}. ${escape(role)}</figcaption></figure>`).join('');
    return `<h1>Review full comic prompt</h1>${status}
      <form method="post" action="${action}/save">${revision}<label>Full image prompt<textarea name="prompt" rows="24" style="width:100%">${escape(request.prompt)}</textarea></label>
      <h2>Reference images</h2>${references}
      <button>Save review edits</button><button formaction="${action}/submit"${blocked ? ' disabled' : ''}>Generate reviewed image</button></form>
      <form method="post" action="${action}/cancel">${revision}<button>Cancel generation</button></form>`;
  }
  if (opts.layout === 'docked') {
    const group = (id: string, item: string) => `<section data-reference-item="${id}"${id === 'basis' ? '' : ' hidden'}>${item}</section>`;
    const slots = request.inputs.map(referenceSlot);
    const definitions = slots.includes('clean-background') ? DETAIL_REFERENCE_SLOTS : slots.includes('full-comic') ? PANEL_REFERENCE_SLOTS : REFERENCE_SLOTS;
    const empty = definitions.filter(({ id }) => !slots.includes(id));
    const references = `<nav aria-label="Reference image slots">${definitions.map(({ id, button }) => `<button type="button" data-reference-slot="${id}" aria-pressed="${id === 'basis'}">${button}</button>`).join('')}</nav>`
      + inputItems.map((item, i) => group(slots[i], item)).join('')
      + (request.referenceSlots
        ? empty.map(({ id, role }) => group(id, input(0, '', emptySlotRole(role), role))).join('')
        : empty.filter(({ id }) => id !== 'object').map(({ id, role }) => group(id, `<p>No ${role.toLowerCase()} attached.</p>`)).join('') + group('object', addRows.join('')));
    const first = (opts.generated?.fullComic && request.inputs.find((_, i) => slots[i] === 'full-comic')) || request.inputs[0];
    const top = opts.image ?? (first && !first.error ? `${promptInputUrl(comic, first.path, dir, root)}?v=${first.digest}` : undefined);
    const previous = top ? `<img src="${escape(top)}" alt="Previous image" data-zoom>` : '<p class="placeholder">No previous image.</p>';
    const art = opts.generated ? generatedImagesView(comic, top ? escape(top) : undefined, opts.generated) : previous;
    return `${DOCK_CSS}<div class="character-workspace prompt-review-dock"><div class="stage-art" data-region="image">${art}</div>`
      + `<div class="review-tabs" role="tablist" data-region="tabs"><button type="button" role="tab" aria-controls="review-prompt" aria-selected="true">Full Prompt</button><button type="button" role="tab" aria-controls="review-refs" aria-selected="false">Reference Images</button><button type="button" role="tab" aria-controls="review-available" aria-selected="false">Available Panel Images</button></div>`
      + `${status}<form id="prompt-review-form" method="post" action="${action}/save" style="flex:1;min-height:0;display:flex;flex-direction:column">${revision}`
      + `<div class="tabpanel" role="tabpanel" id="review-prompt"><label>Full image prompt<textarea name="prompt" rows="12">${escape(request.prompt)}</textarea></label> <button type="button" data-copy-prompt>Copy to clipboard</button>${options}</div>`
      + `<div class="tabpanel" role="tabpanel" id="review-refs" hidden>${references}</div>`
      + `<div class="tabpanel" role="tabpanel" id="review-available" hidden>${available || '<p>No available panel images.</p>'}</div></form>`
      + `<div class="stage-controls dockbar" data-region="controls"><button form="prompt-review-form">Refresh Prompt</button>`
      + (opts.submit === false ? '<p>Return to the terminal and confirm this revision there to generate. Nothing is generated from this page.</p>'
        : `<button form="prompt-review-form" formaction="${action}/submit"${blocked ? ' disabled' : ''}>Generate Image</button>`)
      + `<button form="prompt-review-cancel">Cancel</button>${opts.generated && opts.jobId ? generatedControls({ id: opts.jobId }, opts.generated) : ''}</div>`
      + `<form id="prompt-review-cancel" method="post" action="${action}/cancel">${revision}</form><script src="/assets/prompt-review.js"></script></div>`;
  }
  return `<h2>Review image prompt</h2><p>Save edits to review the updated request, then generate. Clear an input path and role to remove it, or use an empty row to add an input.</p>${status}`
    + `<form method="post" action="${action}/save">${revision}<label>Full image prompt<textarea name="prompt" rows="24" style="width:100%">${escape(request.prompt)}</textarea></label>`
    + inputItems.concat(addRows).join('') + available + options + '<button>Save review edits / refresh inputs</button>'
    + (opts.submit === false ? '<p>Return to the terminal and confirm this revision there to generate. Nothing is generated from this page.</p></form>'
      : `<button formaction="${action}/submit"${blocked ? ' disabled' : ''}>Generate reviewed image</button></form>`)
    + `<form method="post" action="${action}/cancel">${revision}<button>Cancel generation</button></form>`;
}

/** Snapshots also cover source metadata so stale preparation cannot be submitted. */
export function contextDigests(dir: string, paths: string[]): Record<string, string | null> {
  return Object.fromEntries(paths.map(path => [path, existsSync(join(dir, path)) ? digest(join(dir, path)) : null]));
}
