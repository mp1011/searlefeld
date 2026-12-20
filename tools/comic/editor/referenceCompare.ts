import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { confined } from './app';
import { escape, imageComparisonDialog } from './views';

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
export const referenceUrl = (id: string, version: number | string) => `/assets/references/${id.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(version)}`;

/** Every image under the reference folder (symlinks are never followed), as forward-slash ids. */
export function listReferences(root: string, include = (_id: string) => true): string[] {
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  const out: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      const id = `${prefix}${entry.name}`;
      if (!include(id)) continue;
      if (entry.isDirectory()) walk(join(dir, entry.name), `${id}/`);
      else if (entry.isFile() && IMAGE.test(entry.name)) out.push(id);
    }
  };
  try { walk(refs, ''); } catch { /* no reference folder */ }
  return out;
}

export function referenceCompareView(root: string, query: URLSearchParams): string {
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  const ids = listReferences(root);
  const pick = (name: string, fallback: number) => {
    const wanted = query.get(name);
    return ids.includes(wanted || '') ? wanted! : ids[fallback];
  };
  const a = pick('a', 0), b = pick('b', 1 < ids.length ? 1 : 0);
  const url = (id?: string) => { const path = id && confined(refs, id); return path ? referenceUrl(id!, statSync(path).mtimeMs) : undefined; };
  const select = (name: string, selected?: string) => `<label>Image ${name.toUpperCase()}<select name="${name}" data-preview="reference-${name}">${ids.map(id =>
    `<option value="${escape(id)}"${id === selected ? ' selected' : ''} data-url="${escape(url(id) || '')}">${escape(id)}</option>`).join('')}</select></label>`;
  const image = (name: string, id?: string) => url(id) ? `<img id="reference-${name}" src="${escape(url(id)!)}" alt="${escape(id!)}">` : `<p id="reference-${name}" role="status">No reference image available.</p>`;
  if (query.get('full') === '1' && a && b) {
    const back = `/references?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`;
    return imageComparisonDialog({ url: url(a), label: a }, { url: url(b), label: b }, back);
  }
  if (!ids.length) return '<nav><a href="/">← All comics</a></nav><h1>Compare references</h1><p role="status">No reference images found.</p>';
  return `<nav><a href="/">← All comics</a></nav><h1>Compare references</h1><section aria-label="Reference comparison"><form method="get" action="/references"><input type="hidden" name="full" value="1">${select('a', a)}${select('b', b)}<button>Show comparison</button></form><div class="split"><div><h2>A</h2>${image('a', a)}</div><div><h2>B</h2>${image('b', b)}</div></div></section>`;
}
