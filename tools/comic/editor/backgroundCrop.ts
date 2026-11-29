import { readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { LOCATION_DIR, listLocationImages } from './layerSplitterView';
import { validateRegion, type CropRegion } from './cropMath';
import { listLayers } from './layerStore';
import { renderBackground, renderBackgroundBuffer, validateBlur, MAX_BLUR, BASE_KEY } from './backgroundRender';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { loadPanels } from '../panels';
import { readStatus, writeStatus } from '../status';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { cropAndResize, imageSize } from '../stages/background_reference';

/** The per-panel record in the comic folder; `blur` is filled in by the layer-blur step, keyed by layer slug. */
export type { CropRegion };
export interface BackgroundRecord { source: string; region: CropRegion; blur: Record<string, number> }

export const backgroundJsonName = (index: number): string => `${String(index).padStart(2, '0')}_background.json`;

/** Renders the panel-sized background PNG from a record. No AI involved. */
export async function renderCrop(sourcePath: string, region: CropRegion, target: { width: number; height: number }, destination: string): Promise<void> {
  await cropAndResize(sourcePath, { left: region.x, top: region.y, width: region.width, height: region.height }, target, destination);
}

/** Renders the panel-sized PNG a saved record describes (crop plus layer blur). Shared by the editor and the CLI stage. */
export async function renderRecord(root: string, record: BackgroundRecord, target: { width: number; height: number }, destination: string): Promise<void> {
  const file = confined(join(root, LOCATION_DIR), record.source);
  if (!file) throw new Error(`Source image not found: ${record.source}`);
  const layers = listLayers(root, record.source).map(l => ({ slug: l.slug, order: l.order, path: join(root, 'agent_docs/comic_notes/reference_images', l.image) }));
  await renderBackground(file, record.region, target, layers, record.blur ?? {}, destination);
}

/** The saved record for a panel, or undefined when missing or unreadable. */
export function readBackgroundRecord(comicDir: string, index: number): BackgroundRecord | undefined {
  try {
    const r = JSON.parse(readFileSync(join(comicDir, backgroundJsonName(index)), 'utf8')) as BackgroundRecord;
    return typeof r.source === 'string' && r.region && typeof r.region.x === 'number' ? r : undefined;
  } catch { return undefined; }
}

/** Source id (relative to the location folder) for a panel's saved record or, failing that, its configured reference. */
export function preselectSource(ids: string[], record: BackgroundRecord | undefined, reference: string | undefined): string | undefined {
  if (record && ids.includes(record.source)) return record.source;
  const ref = (reference ?? '').trim().replaceAll('\\', '/');
  return ids.find(id => ref === id || ref.endsWith(`location/${id}`));
}

/** Validates the form into a record. Throws a PanelError (400/404); shared by Apply and the live preview. */
async function parseCropForm(root: string, comic: string, form: URLSearchParams) {
  const bad = (message: string) => new PanelError(message, 400);
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const number = Number(form.get('panel'));
  const panels = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const panel = panels.panels[number - 1];
  if (!Number.isInteger(number) || !panel) throw bad('Choose a valid panel.');
  const source = (form.get('source') ?? '').trim().replaceAll('\\', '/');
  const file = source && /\.(png|jpe?g|webp)$/i.test(extname(source)) ? confined(join(root, LOCATION_DIR), source) : undefined;
  if (!file || !statSync(file).isFile()) throw bad('Choose a source image from the location reference folder.');
  const int = (key: string) => { const text = (form.get(key) ?? '').trim(); return /^\d+$/.test(text) ? Number(text) : NaN; };
  const region = { x: int('x'), y: int('y'), width: int('width'), height: int('height') };
  const target = panelPixelSize(panel);
  let image: { width: number; height: number };
  try { image = await imageSize(file); } catch { throw bad('That source image cannot be read.'); }
  const problem = validateRegion(region, image, target);
  if (problem) throw bad(problem);
  const layers = listLayers(root, source);
  const submitted: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) if (key.startsWith('blur:')) submitted[key.slice('blur:'.length)] = value;
  const record: BackgroundRecord = { source, region, blur: validateBlur(submitted, layers.map(l => l.slug)) };
  return { dir, number, record, target };
}

/** Live flattened preview PNG for unsaved form values, scaled to at most `maxWidth` wide. Writes nothing. */
export async function previewCrop(root: string, comic: string, form: URLSearchParams, maxWidth = 640): Promise<Buffer> {
  const { record, target } = await parseCropForm(root, comic, form);
  const scale = Math.min(1, maxWidth / target.width);
  const small = { width: Math.max(1, Math.round(target.width * scale)), height: Math.max(1, Math.round(target.height * scale)) };
  const file = confined(join(root, LOCATION_DIR), record.source)!;
  const layers = listLayers(root, record.source).map(l => ({ slug: l.slug, order: l.order, path: join(root, 'agent_docs/comic_notes/reference_images', l.image) }));
  return renderBackgroundBuffer(file, record.region, small, layers, record.blur);
}

/** Validates the form, then writes background.json and the rendered PNG. Throws a PanelError (400/404) and writes nothing on invalid input. */
export async function applyCrop(root: string, comic: string, form: URLSearchParams): Promise<number> {
  const { dir, number, record, target } = await parseCropForm(root, comic, form);
  const tmp = join(dir, `${number - 1}_crop.tmp.png`);
  try {
    await renderRecord(root, record, target, tmp);
    renameSync(tmp, join(dir, backgroundFileName(number - 1)));
  } finally { rmSync(tmp, { force: true }); }
  writeFileAtomic(join(dir, backgroundJsonName(number - 1)), JSON.stringify(record, null, 2) + '\n');
  const status = readStatus(dir);
  const backgrounds = status.accepted?.['4'];
  if (backgrounds?.includes(number - 1)) {
    writeStatus(dir, {
      ...status,
      completed: status.completed.filter(stage => stage !== 4),
      accepted: { ...status.accepted, '4': backgrounds.filter(index => index !== number - 1) },
    });
  }
  return number;
}

/** One fieldset of blur sliders per source (the source itself is always blurrable, plus one per layer); only the selected source's is enabled (disabled fields are not submitted). */
function blurControls(root: string, ids: string[], current: string, record: BackgroundRecord | undefined, escape: (s: string) => string): string {
  return ids.map(id => {
    const on = id === current;
    const row = (key: string, label: string) => {
      const value = record && record.source === id ? Number(record.blur?.[key]) || 0 : 0;
      return `<label>${escape(label)} <input type="range" name="blur:${escape(key)}" min="0" max="${MAX_BLUR}" step="0.5" value="${value}" data-blur-slider> <output data-blur-output>${value}</output></label>`;
    };
    const rows = row(BASE_KEY, 'Base image (layer 0)') + listLayers(root, id).map(l => row(l.slug, `${l.name} (order ${l.order})`)).join('');
    return `<fieldset data-blur-for="${escape(id)}"${on ? '' : ' disabled hidden'}><legend>Blur</legend>${rows}</fieldset>`;
  }).join('');
}

/** The dropdown, image and aspect-locked rectangle for the Background stage. */
export function cropEditorHtml(root: string, base: string, token: string, panelNumber: number, panel: { width: number; height: number }, record: BackgroundRecord | undefined, reference: string | undefined, escape: (s: string) => string): string {
  const ids = listLocationImages(root);
  if (!ids.length) return '<p role="status">No location reference images found.</p>';
  const current = preselectSource(ids, record, reference) ?? ids[0];
  const target = panelPixelSize(panel as never);
  const url = (id: string) => `/assets/references/location/${id.split('/').map(encodeURIComponent).join('/')}?v=${statSync(join(root, LOCATION_DIR, id)).mtimeMs}`;
  const saved = record && record.source === current ? record.region : undefined;
  const num = (name: keyof CropRegion) => `<label>${name}<input name="${name}" type="number" min="0" step="1" required data-region-field="${name}"${saved ? ` value="${saved[name]}"` : ''}></label>`;
  return `<div class="region-editor" data-aspect="${target.width}:${target.height}"><p>Pick a reference image, then drag a ${target.width}:${target.height} rectangle over it.</p>`
    + `<label>Reference image<select name="source" form="crop-form" data-region-source>${ids.map(id => `<option value="${escape(id)}" data-url="${escape(url(id))}"${id === current ? ' selected' : ''}>${escape(id)}</option>`).join('')}</select></label>`
    + `<div class="crop-columns" style="display:flex;gap:1rem;align-items:flex-start;flex-wrap:wrap"><div class="crop-reference" style="flex:1 1 320px"><div class="region-stage" style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-region-image src="${escape(url(current))}" alt="Reference image" style="display:block;max-width:100%;cursor:crosshair"><div data-region-rect hidden style="position:absolute;box-sizing:border-box;border:3px solid #ffeb00;outline:1px solid #000;pointer-events:none"></div></div></div>`
    + `<div class="crop-result" style="flex:1 1 320px"><h3>Cropped result</h3><img data-live-preview data-preview-url="${base}/crop-preview" alt="Live flattened preview" hidden style="max-width:100%"></div></div>`
    + `<form id="crop-form" method="post" action="${base}/crop">${token}<div class="numbers">${num('x')}${num('y')}${num('width')}${num('height')}</div>${blurControls(root, ids, current, record, escape)}<button>Apply</button> <a role="button" class="cancel" href="${base}?panel=${panelNumber}&amp;stage=4">Cancel</a></form></div>`;
}
