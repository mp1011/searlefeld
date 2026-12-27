import { join } from 'node:path';
import { assetUrl, type EditorResponse } from './app';
import { OVERLAY_STYLES } from './overlayComposite';
import { overlayPanel, overlayPreviewFile, overlayUrl, type OverlayDraft, type OverlayJobs } from './overlayJobs';
import { PanelError } from './panelEditor';
import { promptInputUrl, promptReviewView } from './promptReview';
import { regionCanvas, regionFields } from './regionView';
import { escape, page } from './views';

const hidden = (name: string, value: string | number) => `<input type="hidden" name="${name}" value="${escape(String(value))}">`;

function overlayForm(base: string, panel: number, image: string, draft?: OverlayDraft, ready = false): string {
  const rect = draft?.rect;
  const box = rect && { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  const options = Object.entries(OVERLAY_STYLES).map(([id, label]) =>
    `<option value="${id}"${draft?.style === id ? ' selected' : ''}>${label}</option>`).join('');
  const buttons = draft ? `<button formaction="${base}/preview">Update preview</button>
    <button formaction="${base}/apply"${ready ? '' : ' disabled'}>Apply overlay</button>
    <button formaction="${base}/prepare">Review a new prompt</button>
    <button formaction="${base}/discard" formnovalidate>Discard overlay</button>` : '<button>Review image prompt</button>';
  return `<div class="region-editor"><p>Drag a rectangle over the saved panel to place the overlay.</p>${regionCanvas(image, 'Saved Panel Detail')}
    <form method="post" action="${base}/${draft ? 'preview' : 'prepare'}">${hidden('panel', panel)}${draft ? hidden('version', draft.version) : ''}
    <details${draft ? '' : ' open'}><summary>Rectangle in panel pixels</summary>${regionFields(box)}</details>
    <label>Composite style<select name="style">${options}</select></label>
    <label>Overlay image prompt<textarea name="instructions" rows="3" required>${escape(draft?.instructions ?? '')}</textarea></label>
    ${buttons}</form></div><script src="/assets/region.js"></script>`;
}

export function routeOverlays(jobs: OverlayJobs, method: string, rawPath: string, body: string): Promise<EditorResponse> | undefined {
  const route = /^\/comics\/([^/]+)\/overlays(?:\/(prepare|save|submit|cancel|discard|preview|apply))?$/.exec(rawPath.split('?')[0]);
  if (!route) return;
  return overlayPage(jobs, method, rawPath, body, route[1], route[2]);
}

async function overlayPage(jobs: OverlayJobs, method: string, rawPath: string, body: string, encodedComic: string, action?: string): Promise<EditorResponse> {
  const url = new URL(rawPath, 'http://local');
  const form = new URLSearchParams(body);
  const panel = Number((method === 'POST' ? form.get('panel') : null) ?? url.searchParams.get('panel'));
  let back = '/';
  const html = (status: number, title: string, content: string): EditorResponse => ({ status, type: 'text/html; charset=utf-8', body: page(title, content) });
  try {
    const comic = decodeURIComponent(encodedComic);
    const detailUrl = `/comics/${encodeURIComponent(comic)}?panel=${panel}&amp;stage=5`;
    back = detailUrl;
    const art = overlayPanel(jobs.root, comic, panel);
    const location = overlayUrl(comic, panel);
    back = escape(location);
    if (method === 'POST' && action) {
      await jobs.action(comic, panel, art, action, form);
      return { status: 303, type: 'text/plain', body: '', location };
    }
    if (method !== 'GET' || action) return html(405, 'Overlays', '<p>Open the Overlays page to continue.</p>');
    const base = `/comics/${encodeURIComponent(comic)}/overlays`;
    const draft = jobs.read(art.dir, panel);
    const image = `${assetUrl(comic, art.name)}?v=${encodeURIComponent(art.basis)}`;
    const header = `<header class="topbar"><a href="${detailUrl}">← Panel Detail</a><h1>Overlays · Panel ${panel} of ${art.count}</h1><a role="button" href="/comics/${encodeURIComponent(comic)}?panel=${panel}&amp;stage=6">Continue to Speech</a></header>`;
    if (draft?.state === 'running') {
      return html(200, art.title, `${header}<meta http-equiv="refresh" content="2"><section><p role="status">Generating overlay…</p><img src="${escape(image)}" alt="Saved Panel Detail" data-zoom></section>`);
    }
    if (draft?.state === 'review' || draft?.state === 'failed') {
      const review = promptReviewView(draft.request, comic, jobs.root, art.dir, '', { action: base, panel, warning: draft.error });
      return html(200, art.title, `${header}<section>${review}</section>`);
    }
    if (!draft) return html(200, art.title, `${header}<section><style>.overlay-add[open]+img{display:none}</style><details class="overlay-add"><summary>Add overlay</summary>${overlayForm(base, panel, image)}</details><img src="${escape(image)}" alt="Current Panel Detail" data-zoom></section>`);
    const preview = draft.preview;
    const ready = !!preview && preview.basis === art.basis;
    const urlFor = (file: string) => escape(promptInputUrl(comic, file, art.dir, jobs.root));
    const picture = ready ? `<img src="${urlFor(join(art.dir, overlayPreviewFile(preview.id)))}" alt="Proposed overlay composite" data-zoom>`
      : `<p role="status">Set the rectangle and update the preview before applying.</p><img src="${urlFor(draft.request.destination)}" alt="Generated overlay image" data-zoom>`;
    return html(200, art.title, `${header}<div class="split"><section><h2>Saved panel and placement</h2>${overlayForm(base, panel, image, draft, ready)}</section><section><h2>Composite preview</h2>${picture}</section></div>`);
  } catch (error) {
    return html(error instanceof PanelError ? error.status : 409, 'Overlays', `<p role="alert">${escape((error as Error).message)}</p><a href="${back}">Back to panel</a>`);
  }
}
