import { readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import type { Panel } from '../panels';
import { resolveReference } from '../stages/background';
import { characterReference } from '../stages/character_references';
import { confined } from './app';
import { escape } from './views';
import { listReferences, referenceUrl } from './referenceCompare';

export interface Comparison { id: string; label: string; url?: string; message?: string; /** Hierarchical menu path, e.g. "Reference Images / location / home"; rendered as an optgroup. */ group?: string }

/** Every reference image (alphabetical by path, grouped by disk folder) and every png of the comic (grouped by panel). */
export function libraryOptions(root: string, comicName: string): Comparison[] {
  const out: Comparison[] = [];
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  for (const id of listReferences(root).sort((a, b) => a.localeCompare(b))) {
    const parts = id.split('/');
    out.push({ id: `ref:${id}`, label: parts[parts.length - 1], group: ['Reference Images', ...parts.slice(0, -1)].join(' / '),
      url: referenceUrl(id, statSync(join(refs, id)).mtimeMs), message: `Reference missing: ${id}` });
  }
  const dir = confined(join(root, 'comic_src'), comicName);
  const files = dir ? readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && /\.png$/i.test(e.name)).map(e => e.name).sort((a, b) => a.localeCompare(b)) : [];
  for (const file of files) {
    const match = /^(\d+)_/.exec(file);
    const panel = match ? `Panel ${Number(match[1]) + 1}` : 'Other';
    out.push({ id: `comic:${file}`, label: file, group: `Comic Images / ${panel}`,
      url: `/assets/comics/${encodeURIComponent(comicName)}/${encodeURIComponent(file)}?v=${statSync(join(dir!, file)).mtimeMs}`, message: `Comic image missing: ${file}` });
  }
  return out;
}
export function comparisonOptions(root: string, panel: Panel, background?: string): Comparison[] {
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  const options: Comparison[] = [{ id: 'background', label: 'Panel background', url: background, message: 'No background yet. Generate it in Background Generation.' }];
  const add = (file: string, label: string) => {
    const id = file.split('\\').join('/');
    if (options.some(option => option.id === id)) return;
    const path = confined(refs, file);
    const available = path && statSync(path).isFile() && /\.(png|jpe?g|webp|gif)$/i.test(extname(path));
    options.push({ id, label, url: available ? `/assets/references/${id.split('/').map(encodeURIComponent).join('/')}?v=${statSync(path).mtimeMs}` : undefined,
      message: `Reference missing or inaccessible: ${id}. Restore the file under agent_docs/comic_notes/reference_images or update the panel reference/mapping, then refresh.` });
  };
  const reference = panel.background.reference?.trim();
  if (reference) {
    const file = relative(refs, resolveReference(root, reference.replace(/\\/g, '/')));
    add(file, `Location · ${reference}`);
    // Only the current location folder; never follow symlinks or browse other locations.
    const folder = dirname(file);
    const location = confined(join(refs, 'location'), relative('location', folder));
    if (location && statSync(location).isDirectory() && folder !== 'location') {
      for (const entry of readdirSync(location, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isFile() && /\.(png|jpe?g|webp|gif)$/i.test(entry.name)) add(join(folder, entry.name), `Location · ${entry.name}`);
      }
    }
  } else options.push({ id: 'location-empty', label: 'Location references', message: 'No location reference selected. Set the background reference in Panel Review to browse that location.' });
  const cast = new Set(panel.characters.map(c => c.character.trim()).filter(Boolean));
  for (const name of cast) {
    const mapping = characterReference(name);
    if (mapping) add(mapping.sheet, `Character · ${name}`);
    else options.push({ id: `unmapped:${name}`, label: `Character · ${name}`, message: `No reference mapping for ${name}. Add an existing sheet to stages/character_references.ts, then refresh.` });
  }
  if (!cast.size) options.push({ id: 'cast-empty', label: 'Character references', message: 'No characters in this panel.' });
  return options;
}

/** Ungrouped options first, then one optgroup per menu path in first-seen order. */
function selectOptions(options: Comparison[], choice: (o: Comparison) => string): string {
  const groups = new Map<string, Comparison[]>();
  for (const o of options.filter(o => o.group)) groups.set(o.group!, [...(groups.get(o.group!) || []), o]);
  return options.filter(o => !o.group).map(choice).join('')
    + [...groups].map(([name, items]) => `<optgroup label="${escape(name)}">${items.map(choice).join('')}</optgroup>`).join('');
}
/** Repository-relative path of the image behind an asset URL (references or comic_src), for copying into prompts. */
export function repoPathForUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const [pathname] = url.split('?');
  const decode = (parts: string[]) => parts.map(decodeURIComponent).join('/');
  const ref = /^\/assets\/references\/(.+)$/.exec(pathname);
  if (ref) return `agent_docs/comic_notes/reference_images/${decode(ref[1].split('/'))}`;
  const comic = /^\/assets\/comics\/(.+)$/.exec(pathname);
  return comic ? `comic_src/${decode(comic[1].split('/'))}` : undefined;
}
const selectOption = (options: Comparison[], query: URLSearchParams) => options.find(option => option.id === query.get('compare')) || options[0];
const fallbackMessage = (option: Comparison) => option.message || 'No reference images available. Update the panel reference or cast in Panel Review, then refresh.';

/** The page-state params (character, phase, adjust, effect, edit, ...) that must survive a trip into the comparison and back. */
const KEEP_EXCLUDED = new Set(['panel', 'stage', 'compare', 'full']);
const keptParams = (query: URLSearchParams): [string, string][] => [...query.entries()].filter(([k]) => !KEEP_EXCLUDED.has(k));
const keptQuery = (query: URLSearchParams) => keptParams(query).map(([k, v]) => `&amp;${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('');

export function comparisonView(options: Comparison[], base: string, panel: number, stage: number, query: URLSearchParams): string {
  const selected = selectOption(options, query);
  const index = options.indexOf(selected);
  const link = (offset: number, label: string) => {
    const option = options[index + offset];
    return option ? `<a href="${base}?panel=${panel}&amp;stage=${stage}${keptQuery(query)}&amp;compare=${encodeURIComponent(option.id)}">${label}</a>` : `<span>${label}</span>`;
  };
  const choice = (option: Comparison) => `<option value="${escape(option.id)}"${option === selected ? ' selected' : ''} data-url="${escape(option.url || '')}" data-message="${escape(fallbackMessage(option))}">${escape(option.label)}</option>`;
  const status = selected.url ? 'Loading comparison image…' : fallbackMessage(selected);
  return `<section aria-label="Comparison"><h2>Compare</h2><form method="get" action="${base}"><input type="hidden" name="panel" value="${panel}"><input type="hidden" name="stage" value="${stage}">${keptParams(query).map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`).join('')}<input type="hidden" name="full" value="1"><label>Comparison image<select name="compare">${selectOptions(options, choice)}</select></label><button>Show comparison</button></form><nav aria-label="Comparison navigation">${link(-1, 'Previous reference')} · ${link(1, 'Next reference')}</nav><h3 id="comparison-title">${escape(selected.label)}</h3>${repoPathForUrl(selected.url) ? `<p class="image-path"><code id="comparison-path">${escape(repoPathForUrl(selected.url)!)}</code></p>` : ''}<p role="status" id="comparison-status">${escape(status)}</p><img id="comparison-image" data-zoom${selected.url ? ` src="${escape(selected.url)}"` : ' hidden'} alt="${escape(selected.label)}"></section>`;
}

/** Full-screen modal: panel image left, comparison right; Back / Side by Side / Flip. Behavior lives in COMPARISON_SCRIPT (CSP forbids inline scripts). */
export function fullComparisonView(options: Comparison[], base: string, panel: number, stage: number, query: URLSearchParams, panelImage?: string): string {
  const selected = selectOption(options, query);
  const back = `${base}?panel=${panel}&amp;stage=${stage}${keptQuery(query)}&amp;compare=${encodeURIComponent(selected.id)}`;
  const side = (url: string | undefined, label: string, message: string, id: string) => url
    ? `<img id="${id}" class="full-image" src="${escape(url)}" alt="${escape(label)}">` : `<p id="${id}" class="full-image" role="status">${escape(message)}</p>`;
  const left = side(panelImage, 'Panel image', 'No artwork for this phase yet.', 'full-panel');
  const right = side(selected.url, selected.label, fallbackMessage(selected), 'full-compare');
  return `<div id="full-comparison" class="modal" role="dialog" aria-modal="true" aria-label="Full-size comparison" data-mode="side" data-shown="panel"><div class="full-images">${left}${right}</div><div class="full-controls"><a href="${back}" role="button">Back</a><button type="button" data-full-mode="side">Side by Side</button><button type="button" data-full-mode="flip">Flip</button></div></div>`;
}

export const COMPARISON_SCRIPT = `document.addEventListener('change', function (e) {
  var s = e.target;
  if (s && s.dataset && s.dataset.preview && s.selectedOptions) {
    var t = document.getElementById(s.dataset.preview), u2 = s.selectedOptions[0].dataset.url;
    if (t && u2) { t.src = u2; t.alt = s.value; }
    return;
  }
  if (!s || s.name !== 'compare' || !s.selectedOptions) return;
  var o = s.selectedOptions[0], i = document.getElementById('comparison-image'), st = document.getElementById('comparison-status'), u = o.dataset.url;
  document.getElementById('comparison-title').textContent = o.textContent;
  if (u) { st.textContent = 'Loading comparison image…'; i.hidden = false; i.alt = o.textContent; i.src = u; }
  else { st.textContent = o.dataset.message; i.hidden = true; i.removeAttribute('src'); }
});
document.addEventListener('load', function (e) {
  if (e.target && e.target.id === 'comparison-image') document.getElementById('comparison-status').textContent = 'Comparison image loaded.';
}, true);
document.addEventListener('error', function (e) {
  if (e.target && e.target.id === 'comparison-image') document.getElementById('comparison-status').textContent = 'Comparison image could not be loaded. Restore the reference file and refresh.';
}, true);
document.addEventListener('click', function (e) {
  var t = e.target, im = t && t.closest ? t.closest('img[data-zoom]') : null; // only data-zoom images open the viewer (and get the zoom-in cursor)
  if (im && im.src && !im.closest('.modal') && !im.closest('a')) {
    var m = document.createElement('div');
    m.className = 'modal'; m.id = 'image-viewer'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Full-size image');
    m.innerHTML = '<div id="viewer-dims" class="viewer-dims" hidden></div><div class="full-images viewer-single"><img class="full-image"></div><div class="full-controls"><button type="button" data-viewer-back="1">Back</button><button type="button" data-viewer-size="full">Full Size</button><button type="button" data-viewer-size="original">Original Size</button></div>';
    m.dataset.size = 'full';
    var vi = m.querySelector('img'); vi.src = im.src; vi.alt = im.alt;
    document.body.appendChild(m);
    return;
  }
  var sz = t && t.closest ? t.closest('[data-viewer-size]') : null;
  if (sz) {
    var vm = document.getElementById('image-viewer'), vd = document.getElementById('viewer-dims'), pi = vm.querySelector('img');
    vm.dataset.size = sz.dataset.viewerSize;
    if (sz.dataset.viewerSize === 'original') { vd.textContent = pi.naturalWidth + ' × ' + pi.naturalHeight + ' px'; vd.hidden = false; }
    else vd.hidden = true;
    return;
  }
  var back = t && t.closest ? t.closest('[data-viewer-back]') : null;
  if (back) { var vw = document.getElementById('image-viewer'); if (vw) vw.remove(); return; }
  var b = e.target && e.target.closest ? e.target.closest('[data-full-mode]') : null;
  if (!b) return;
  var v = document.getElementById('full-comparison');
  if (b.dataset.fullMode === 'side') v.dataset.mode = 'side';
  else if (v.dataset.mode !== 'flip') { v.dataset.mode = 'flip'; v.dataset.shown = 'panel'; }
  else v.dataset.shown = v.dataset.shown === 'panel' ? 'compare' : 'panel';
});
`;
