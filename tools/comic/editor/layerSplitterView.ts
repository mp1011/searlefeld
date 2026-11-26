import { readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { escape } from './views';
import { layerListView, layerOutlines } from './layerListView';
import { listLayers } from './layerStore';
import { spinnerBlock, SPINNER_STYLE } from './progressView';
import { LAYER_JOBS_BASE, type LayerJob } from './layerJobs';
import { measureLink } from './floorScale';

export const LOCATION_DIR = 'agent_docs/comic_notes/reference_images/location';
const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
export const assetUrl = (id: string, mtime: number) => `/assets/references/location/${id.split('/').map(encodeURIComponent).join('/')}?v=${mtime}`;

/** Every image under the location reference folder (symlinks are never followed), as forward-slash ids. */
export function listLocationImages(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      else if (entry.isFile() && IMAGE.test(entry.name)) out.push(`${prefix}${entry.name}`);
    }
  };
  try { walk(join(root, LOCATION_DIR), ''); } catch { /* no location folder */ }
  return out;
}

export interface SplitRequest { source: string; x: number; y: number; width: number; height: number; prompt: string; name: string; order: number }

/** Validate the splitter form; throws a 400 PanelError with a user-facing message. */
export function parseSplitRequest(root: string, form: URLSearchParams): SplitRequest {
  const bad = (message: string) => new PanelError(message, 400);
  const source = (form.get('source') ?? '').trim().replaceAll('\\', '/');
  const file = source && IMAGE.test(extname(source)) ? confined(join(root, LOCATION_DIR), source) : undefined;
  if (!file || !statSync(file).isFile()) throw bad('Choose a source image from the location reference folder.');
  const int = (key: string, label: string, min: number) => {
    const text = (form.get(key) ?? '').trim();
    if (!/^\d+$/.test(text) || Number(text) < min) throw bad(`${label} must be a whole number${min ? ` of at least ${min}` : ''}.`);
    return Number(text);
  };
  const box = { x: int('x', 'x', 0), y: int('y', 'y', 0), width: int('width', 'Rectangle width (draw a rectangle on the image)', 1), height: int('height', 'Rectangle height (draw a rectangle on the image)', 1) };
  const name = (form.get('name') ?? '').trim();
  if (!name) throw bad('Layer name is required.');
  const order = int('order', 'Layer order (0 is reserved for the background itself; use 1 or higher)', 1);
  return { source, ...box, prompt: form.get('prompt') ?? '', name, order };
}

/** `running` is the extraction in progress, shown as a spinner so it is visible after navigating away and back. */
export function layerSplitterView(root: string, notice = '', selected = '', running?: LayerJob): string {
  const ids = listLocationImages(root);
  const current = ids.includes(selected) ? selected : ids[0];
  const location = join(root, LOCATION_DIR);
  const url = (id: string) => { const path = confined(location, id); return path ? assetUrl(id, statSync(path).mtimeMs) : ''; };
  if (!ids.length) return '<nav><a href="/">← All comics</a></nav><h1>Background Layer Splitter</h1><p role="status">No location images found.</p>';
  const layers = listLayers(root, current);
  const num = (name: string) => `<label>${name}<input name="${name}" type="number" min="0" step="1" required data-region-field="${name}"></label>`;
  return `<nav><a href="/">← All comics</a></nav><h1>Background Layer Splitter</h1>${notice}${running ? (running.state === 'awaiting_prompt_review' ? `<p role="status">Extraction of layer "${escape(running.request.name)}" is awaiting your review. <a href="${LAYER_JOBS_BASE}/${encodeURIComponent(running.id)}">Review the request</a></p>` : `${SPINNER_STYLE}${spinnerBlock(running, `Extracting layer "${escape(running.request.name)}".`, LAYER_JOBS_BASE)}`) : ''}<div class="region-editor"><p><a href="${measureLink(current)}">Measure floor and scale for this image</a></p><p>Pick a source image, then drag over it to select the area to extract (or type the box in source-image pixels).</p>`
    + `<label>Source image<select name="source" form="splitter-form" data-splitter-source>${ids.map(id => `<option value="${escape(id)}" data-url="${escape(url(id))}"${id === current ? ' selected' : ''}>${escape(id)}</option>`).join('')}</select></label>`
    + `<div class="region-stage" style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-region-image src="${escape(url(current))}" alt="Source image" style="display:block;max-width:100%;cursor:crosshair">${layerOutlines(layers)}<div data-region-rect hidden style="position:absolute;box-sizing:border-box;border:3px solid #ffeb00;outline:1px solid #000;pointer-events:none"></div></div>`
    + `<form id="splitter-form" method="post" action="/layer-splitter"><div class="numbers">${num('x')}${num('y')}${num('width')}${num('height')}</div>`
    + `<label>Prompt<textarea name="prompt" rows="3" placeholder="Describe what to extract (leave blank to use the rectangle as-is)"></textarea></label>`
    + `<label>Layer name<input name="name" required></label><label>Layer order (0 is the background itself)<input name="order" type="number" min="1" step="1" required></label>`
    + `<button>Extract</button></form></div>${layerListView(current, layers)}`;
}

/** Reloads the page for the chosen source (so its layers are listed) and outlines each layer's region over the image (the CSP forbids inline scripts). */
export const LAYER_SPLITTER_SCRIPT = `document.addEventListener('change', function (e) {
  var s = e.target;
  if (!s || !s.hasAttribute || !s.hasAttribute('data-splitter-source')) return;
  location.search = '?source=' + encodeURIComponent(s.value);
});
document.addEventListener('click', function (e) {
  var b = e.target && e.target.closest && e.target.closest('[data-view-mode]');
  if (!b) return;
  var row = b.closest('[data-layer-row]'), mode = b.getAttribute('data-view-mode');
  var orig = row.querySelector('[data-view-original]'), layer = row.querySelector('[data-view-layer]');
  orig.hidden = mode === 'layer';
  layer.hidden = mode === 'original';
  // Both: the full-size transparent layer sits on top of the original, in the same box.
  layer.style.position = mode === 'both' ? 'absolute' : 'static';
  layer.style.left = '0'; layer.style.top = '0'; layer.style.width = mode === 'both' ? '100%' : '';
});
function placeLayerBoxes(img) {
  if (!img.naturalWidth) return;
  document.querySelectorAll('[data-layer-box]').forEach(function (el) {
    var b = el.getAttribute('data-layer-box').split(',').map(Number);
    el.style.left = (b[0] / img.naturalWidth * 100) + '%'; el.style.top = (b[1] / img.naturalHeight * 100) + '%';
    el.style.width = (b[2] / img.naturalWidth * 100) + '%'; el.style.height = (b[3] / img.naturalHeight * 100) + '%';
  });
}
document.addEventListener('DOMContentLoaded', function () {
  var img = document.querySelector('[data-region-image]');
  if (!img) return;
  if (img.complete) placeLayerBoxes(img); else img.addEventListener('load', function () { placeLayerBoxes(img); });
});`;
