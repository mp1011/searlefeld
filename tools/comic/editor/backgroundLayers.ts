import { statSync } from 'node:fs';
import { join } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { applyCrop, previewCrop, readBackgroundRecord, type BackgroundRecord } from './backgroundCrop';
import { listLayers } from './layerStore';
import { BASE_KEY, MAX_BLUR } from './backgroundRender';
import { COMIC_SRC_DIR } from '../scaffold';

/** Rebuilds the crop form from the panel's saved record, taking only the `blur:` entries from the submitted form. Throws a PanelError (400/404). */
function layersForm(root: string, comic: string, form: URLSearchParams): URLSearchParams {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const number = Number(form.get('panel'));
  const record = Number.isInteger(number) && number >= 1 ? readBackgroundRecord(dir, number - 1) : undefined;
  if (!record) throw new PanelError('Set the background crop before editing layers.', 400);
  const out = new URLSearchParams({ panel: String(number), source: record.source, x: String(record.region.x), y: String(record.region.y), width: String(record.region.width), height: String(record.region.height) });
  for (const [key, value] of form.entries()) if (key.startsWith('blur:')) out.append(key, value);
  return out;
}

/** Live preview PNG for unsaved blur values over the saved crop. Writes nothing. */
export const previewLayers = (root: string, comic: string, form: URLSearchParams): Promise<Buffer> => previewCrop(root, comic, layersForm(root, comic, form));

/** Persists the submitted blur map (crop unchanged) and re-renders the background PNG. Returns the panel number. */
export const applyLayers = (root: string, comic: string, form: URLSearchParams): Promise<number> => applyCrop(root, comic, layersForm(root, comic, form));

/** The Edit Layers page body: one live preview image, a blur slider per source layer, Apply and Cancel. */
export function layersPageHtml(root: string, base: string, token: string, panel: number, record: BackgroundRecord | undefined, escape: (s: string) => string): string {
  const back = `${base}?panel=${panel}&amp;stage=4`;
  if (!record) return `<p role="status">No background crop saved yet. <a href="${back}&amp;edit=crop">Edit Crop</a> first.</p><a role="button" class="cancel" href="${back}">Cancel</a>`;
  const row = (key: string, label: string) => {
    const value = Number(record.blur?.[key]) || 0;
    return `<label>${escape(label)} <input type="range" name="blur:${escape(key)}" min="0" max="${MAX_BLUR}" step="0.5" value="${value}" data-blur-slider> <output data-blur-output>${value}</output></label>`;
  };
  const rows = row(BASE_KEY, 'Base image (layer 0)') + listLayers(root, record.source).map(l => row(l.slug, `${l.name} (order ${l.order})`)).join('');
  return `<div class="layers-editor"><p>Adjust each layer's blur; the image updates as you go. Nothing is saved until you apply.</p>`
    + `<img data-live-preview data-preview-url="${base}/layers-preview?panel=${panel}" alt="Live flattened preview" style="max-width:100%">`
    + `<form id="layers-form" method="post" action="${base}/layers">${token}<fieldset><legend>Blur</legend>${rows}</fieldset><button>Apply</button> <a role="button" class="cancel" href="${back}">Cancel</a></form></div>`;
}

/** Drives the sliders (the CSP forbids inline scripts): refreshes the single preview image, debounced, from the unsaved values. */
export const LAYERS_SCRIPT = `(function () {
  function init(root) {
    var form = root.querySelector('#layers-form'), live = root.querySelector('[data-live-preview]'), timer = null;
    function preview() { var q = new URLSearchParams(); new FormData(form).forEach(function (v, k) { if (k.indexOf('blur:') === 0) q.append(k, v); }); live.src = live.getAttribute('data-preview-url') + '&' + q.toString(); }
    root.querySelectorAll('[data-blur-slider]').forEach(function (s) {
      s.addEventListener('input', function () { s.parentNode.querySelector('[data-blur-output]').textContent = s.value; clearTimeout(timer); timer = setTimeout(preview, 100); });
    });
    preview();
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('.layers-editor').forEach(init); });
})();`;
