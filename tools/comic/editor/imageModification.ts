import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { characterFileName } from '../stages/character';
import type { EditorResponse } from './app';
import type { ImageRevisionJob, ImageRevisionJobs } from './imageRevisionJobs';
import { BACKUP, editableReference, ORIGINAL, revisionImage, revisionSlot, type RevisionImage, type RevisionSlot, type RevisionSource } from './imageRevisionStore';
import { PanelError } from './panelEditor';
import { SPINNER_STYLE } from './progressView';
import { REFERENCE_ROOT } from './referenceChoice';
import { listReferences, referenceUrl } from './referenceCompare';
import { escape, imageComparisonDialog, page } from './views';

const BASE = '/modify-image';
const galleryLink = `<nav><a href="${BASE}">← Modify Image</a></nav>`;
const html = (status: number, title: string, content: string): EditorResponse =>
  ({ status, type: 'text/html; charset=utf-8', body: page(title, content) });
const redirect = (location: string): EditorResponse => ({ status: 303, type: 'text/plain', body: '', location });
const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`;

function editUrl(image: string, source: RevisionSource = 'reference', revision = ORIGINAL, compare?: string): string {
  const query = new URLSearchParams({ image });
  if (source === 'panel') query.set('source', source);
  if (revision !== ORIGINAL) query.set('revision', revision);
  if (compare) query.set('compare', compare);
  return `${BASE}?${query}`;
}

export function panelModifierUrl(comic: string, panel: number): string {
  return editUrl(`${comic}/${characterFileName(panel - 1)}`, 'panel');
}

function gallery(root: string, filter: string | null): string {
  const active = filter === 'character' || filter === 'location' ? filter : '';
  const ids = listReferences(root, editableReference).filter(id => !active || id.startsWith(`${active}/`));
  const filters = [['', 'All'], ['character', 'Character'], ['location', 'Location']];
  const nav = filters.map(([id, label]) =>
    `<a href="${id ? `${BASE}?filter=${id}` : BASE}"${active === id ? ' aria-current="page"' : ''}>${label}</a>`).join(' · ');
  const cards = ids.map(id => {
    const version = statSync(join(root, REFERENCE_ROOT, id), { throwIfNoEntry: false })?.mtimeMs;
    if (version === undefined) return '';
    const href = escape(editUrl(id));
    return `<article style="overflow-wrap:anywhere"><a href="${href}"><img src="${escape(referenceUrl(id, version))}" alt="" loading="lazy" style="height:180px"><br>${escape(id)}</a></article>`;
  }).join('');
  return `<nav><a href="/">← Image Creator</a></nav><h1>Modify Image</h1><nav aria-label="Image filters">${nav}</nav><br>`
    + (cards ? `<div class="catalog">${cards}</div>` : '<p>No reference images found.</p>');
}

function label(selection: string): string {
  if (selection === ORIGINAL) return 'Original';
  return selection === BACKUP ? '000.png (Original backup)' : selection;
}

const imageUrl = (image: RevisionImage, source: RevisionSource) => source === 'panel'
  ? `/assets/comics/${image.id.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(image.version)}`
  : referenceUrl(image.id, image.version);

function imageEditor(slot: RevisionSlot, selected: string, job?: ImageRevisionJob): string {
  const { original, panel, revisions } = slot;
  const source = panel ? 'panel' : 'reference';
  const imageFields = hidden('image', original.id) + (panel ? hidden('source', source) : '');
  const comicLink = panel
    ? `<nav><a href="/comics/${encodeURIComponent(panel.comic)}?panel=${panel.number}&amp;stage=5">← Back to comic</a></nav>` : '';
  const main = revisionImage(slot, selected);
  const busy = job?.state === 'running';
  const jobUrl = job ? `${BASE}/jobs/${job.request}` : '';
  const action = (name: 'accept' | 'delete', revision: RevisionImage, target: string) =>
    `<form method="post" action="${BASE}/${name}">${imageFields}${hidden('basis', selected)}${hidden('target', target)}`
    + hidden('targetVersion', revision.version) + hidden('originalVersion', original.version)
    + `<button type="submit"${busy ? ' disabled' : ''}>${name === 'accept' ? 'Accept' : 'Delete'}</button></form>`;
  const row = (revision: RevisionImage, target: string) => {
    const current = target === selected;
    const name = label(target);
    const preview = `<a href="${escape(editUrl(original.id, source, target))}" class="revision-select"${current ? ' aria-current="true"' : ''}>`
      + `<img src="${escape(imageUrl(revision, source))}" alt="" loading="lazy">${escape(name)}</a>`;
    const compare = current ? '' : `<a href="${escape(editUrl(original.id, source, selected, target))}" role="button" aria-label="Compare with ${escape(name)}">Compare</a>`;
    const changes = target === ORIGINAL ? '' : action('accept', revision, target) + action('delete', revision, target);
    return `<li>${preview}${compare || changes ? `<div class="revision-actions">${compare}${changes}</div>` : ''}</li>`;
  };
  const rows = row(original, ORIGINAL) + revisions.map(revision => row(revision, posix.basename(revision.id))).join('');
  const controls = busy
    ? `${SPINNER_STYLE}<div data-job-progress data-progress-url="${jobUrl}/progress" role="status"><span class="spinner" aria-hidden="true" style="display:inline-block;vertical-align:middle"></span> Generating image… <a href="${jobUrl}">Check progress</a></div>`
    : '<button type="submit">Generate</button>';
  return `${galleryLink}${comicLink}<h1 style="overflow-wrap:anywhere">${escape(original.id)}</h1><div class="editor revision-editor">`
    + `<aside><section aria-label="Revisions"><h2>Revisions</h2><ul class="revision-list">${rows}</ul></section></aside>`
    + `<section aria-label="Image editor"><h2>${label(selected)}</h2><img src="${escape(imageUrl(main, source))}" alt="${escape(label(selected))}" data-zoom style="width:auto;max-width:100%;box-sizing:border-box;border:1px solid #333">`
    + (job?.error ? `<p role="alert">${escape(job.error)}</p>` : '')
    + `<form class="prompt-panel" method="post" action="${BASE}/generate">${imageFields}${hidden('basis', selected)}`
    + hidden('sourceVersion', main.version) + hidden('request', randomUUID())
    + `<label>What should change? <textarea name="prompt" required${busy ? ' disabled' : ''}>\n${escape(job?.prompt ?? '')}</textarea></label>${controls}</form></section></div>`;
}

function comparison(slot: RevisionSlot, selected: string, other: string): string {
  if (selected === other) throw new PanelError('Choose a different image to compare.', 400);
  const source = slot.panel ? 'panel' : 'reference';
  const side = (selection: string) => ({ label: label(selection), url: imageUrl(revisionImage(slot, selection), source) });
  return imageComparisonDialog(side(selected), side(other), editUrl(slot.original.id, source, selected));
}

export function routeImageModification(
  jobs: ImageRevisionJobs, method: string, rawPath: string, body: string,
): Promise<EditorResponse> | undefined {
  const path = rawPath.split('?')[0];
  if (path !== BASE && !path.startsWith(`${BASE}/`)) return;
  return handleImageModification(jobs, method, path, rawPath, body);
}

async function handleImageModification(
  jobs: ImageRevisionJobs, method: string, path: string, rawPath: string, body: string,
): Promise<EditorResponse> {
  const read = method === 'GET' || method === 'HEAD';
  let image = '';
  let source: RevisionSource = 'reference';
  let basis = ORIGINAL;
  try {
    if (read && path === BASE) {
      const query = new URLSearchParams(rawPath.split('?')[1]);
      image = query.get('image') ?? '';
      if (!image) return html(200, 'Modify Image', gallery(jobs.root, query.get('filter')));
      source = query.get('source') === 'panel' ? 'panel' : 'reference';
      basis = query.get('revision') ?? ORIGINAL;
      const slot = revisionSlot(jobs.root, image, source);
      const other = query.get('compare');
      return other ? html(200, 'Compare images', comparison(slot, basis, other))
        : html(200, 'Modify Image', imageEditor(slot, basis));
    }
    const jobPath = /^\/modify-image\/jobs\/([0-9a-f-]+)(\/progress)?$/.exec(path);
    if (read && jobPath) {
      const job = jobs.get(jobPath[1]);
      if (!job) {
        if (jobPath[2]) return { status: 404, type: 'application/json', body: '{"busy":false}' };
        throw new PanelError('Generation job not found. Reopen the image to see its saved revisions.', 404);
      }
      if (jobPath[2]) return { status: 200, type: 'application/json', body: JSON.stringify({ busy: job.state === 'running' }) };
      image = job.image;
      source = job.source;
      basis = job.basis;
      if (job.state === 'succeeded') return redirect(editUrl(image, source, job.revision));
      const slot = revisionSlot(jobs.root, image, source);
      if (basis !== ORIGINAL && !slot.revisions.some(revision => posix.basename(revision.id) === basis)) basis = ORIGINAL;
      return html(200, 'Modify Image', imageEditor(slot, basis, job));
    }
    const action = path.slice(BASE.length + 1);
    if (method === 'POST' && (action === 'generate' || action === 'accept' || action === 'delete')) {
      const form = new URLSearchParams(body);
      const value = (name: string) => form.get(name) ?? '';
      image = value('image');
      source = value('source') === 'panel' ? 'panel' : 'reference';
      basis = value('basis') || ORIGINAL;
      if (action === 'generate') {
        const job = jobs.start({ image, source, basis, prompt: value('prompt'), request: value('request'), sourceVersion: value('sourceVersion') });
        return redirect(`${BASE}/jobs/${job.request}`);
      }
      await jobs.change(action, image, source, value('target'), value('targetVersion'), value('originalVersion'));
      return redirect(editUrl(image, source, action === 'accept' || value('target') === basis ? ORIGINAL : basis));
    }
    throw new PanelError('Page not found.', 404);
  } catch (error) {
    const status = error instanceof PanelError ? error.status : 409;
    const back = image ? `<p><a href="${escape(editUrl(image, source))}">Reopen image</a></p>` : '';
    return html(status, 'Modify Image', `${galleryLink}<p role="alert">${escape((error as Error).message)}</p>${back}`);
  }
}
