import type { Comic } from './app';
import { LAST_STAGE } from '../status';
import { panelView, type JobOverride } from './panelView';
const finished = (comic: Comic): boolean => !!comic.status && comic.status.stage > LAST_STAGE;
export const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const artwork = (url?: string, title = 'Comic artwork') => url ? `<img src="${escape(url)}" alt="${escape(title)}" data-zoom>` : '<div class="placeholder">No artwork yet — panel descriptions are ready to browse.</div>';
const error = (comic: Comic) => comic.error ? `<p role="alert">${escape(comic.error)}</p>` : '';
export function catalog(comics: Comic[]): string {
  return `<h1>Image Creator</h1><p><a href="/new">Start New Comic</a> · <a href="/references">Compare references</a> · <a href="/layer-splitter">Background Layer Splitter</a> · <a href="/character-sizes">Character Sizes</a> · <a href="/background-measurement">Background Measurement</a></p><p>Select a comic to open its current panels and artwork.</p><div class="catalog">${comics.map(comic => `<article><h2><a href="/comics/${encodeURIComponent(comic.name)}">${escape(comic.title)}</a></h2><p>${escape(comic.name)} · ${finished(comic) ? 'Finished' : 'In progress'}</p>${artwork(comic.image)}${error(comic)}</article>`).join('') || '<p>No comics yet. Choose Start New Comic to begin.</p>'}</div>`;
}
export function comicView(comic: Comic, query = new URLSearchParams(), job?: JobOverride): string {
  return `<header class="topbar"><nav><a href="/">← All comics</a></nav><h1>${escape(comic.title)}</h1></header>${error(comic)}${comic.panels && comic.status ? panelView(comic, query, job) : ''}`;
}
/** Editor stylesheet. Only `img[data-zoom]` opens the full-size viewer, so only it gets the zoom-in cursor. */
const STYLE = [
  'body{font:16px system-ui,sans-serif;margin:0;background:#f4f1eb;color:#252730}main{max-width:1680px;margin:auto;padding:16px 24px}h1{font-size:2rem}a{color:#264f88}',
  'article,section{background:white;border:1px solid #d1ccc1;border-radius:12px;padding:16px;min-width:0}.catalog{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:20px}',
  'img{width:100%;max-height:550px;object-fit:contain}img[data-zoom]{cursor:zoom-in}.placeholder{padding:48px 20px;background:#eae7df;color:#555;text-align:center;border-radius:8px}',
  '[role=alert]{color:#9a2525;white-space:pre-wrap;overflow-wrap:anywhere}section{margin-bottom:16px}p{line-height:1.5}',
  '.topbar{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px 20px;margin-bottom:12px}.topbar h1{font-size:1.6rem;margin:0}.hint{font-size:.85rem;color:#6b6b6b;margin:0}',
  // Editor shell: sticky compact panel list, phase bar, then the stage and Compare panes side by side.
  '.editor{display:grid;grid-template-columns:140px minmax(0,1fr);gap:16px;align-items:start}',
  '.panels{display:flex;flex-direction:column;gap:8px;position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto}',
  '.panels a,.phases a{padding:8px 10px;border:1px solid #bdb7aa;border-radius:8px;background:white;text-decoration:none}.panels a{display:flex;flex-direction:column;gap:4px;font-size:.9rem}.panels img{max-height:72px;cursor:pointer}',
  '.phases{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}.phases span{padding:8px 10px;color:#8a8a8a}[aria-current]{outline:3px solid #264f88}',
  '.split{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:16px;align-items:start}.split h2{font-size:1.15rem;margin:0 0 10px}.split h3{font-size:1rem;margin:8px 0}',
  '.split>section[aria-label=Comparison]{position:sticky;top:12px}',
  // Artwork is capped to the viewport so the whole image is visible without scrolling.
  '.split img[data-zoom]{max-height:calc(100vh - 190px)}.stage-art{text-align:center;background:#eae7df;border-radius:8px;padding:4px;margin-bottom:8px}.stage-art .placeholder{margin:0}',
  // Region image keeps its aspect ratio (width:auto) so the drag rectangle maps to source pixels.
  '.region-stage img{width:auto!important;max-height:calc(100vh - 190px)}.stage-art:has(.region-editor){background:none;padding:0;text-align:left}',
  '.approve{display:flex;align-items:center;flex-wrap:wrap;gap:4px 12px}.approve span{color:#2d6a2d;font-weight:600}',
  '.image-actions{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:4px 16px;align-items:end;border-top:1px solid #e3ded4;margin-top:8px;padding-top:4px}.image-actions label{margin:6px 0;font-size:.9rem}.image-actions textarea{min-height:0}',
  '.reference-choice{grid-column:1/-1}.reference-preview{display:block;max-width:100%;max-height:240px;margin:8px 0}',
  'a[role=button]{display:inline-block;padding:10px 16px;margin:8px 8px 8px 0;border:1px solid #767676;border-radius:3px;background:#efefef;color:inherit;text-decoration:none}',
  'label{display:block;margin:12px 0}input,textarea,select{display:block;box-sizing:border-box;width:100%;font:inherit;padding:8px;border:1px solid #aaa;border-radius:4px}textarea{min-height:90px}input[type=hidden]{display:none}button{font:inherit;padding:10px 16px;margin:8px 8px 8px 0;cursor:pointer}fieldset{margin:16px 0;border:1px solid #ccc}.numbers{display:grid;grid-template-columns:1fr 1fr;gap:12px}.description{white-space:pre-wrap}',
  // Full-size viewer and comparison modals.
  'body:has(.modal){overflow:hidden}.modal{position:fixed;inset:0;z-index:100;background:#1d1e24;display:flex;flex-direction:column;overflow:hidden}.full-images{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px}.full-image{width:100%;height:100%;min-height:0;max-height:none;object-fit:contain;box-sizing:border-box;color:#eee}.viewer-single{grid-template-columns:1fr}.viewer-dims{flex:none;text-align:center;padding:6px;color:#eee;background:#2d2f38}',
  '#image-viewer[data-size=original] .full-images{display:block;overflow:auto}#image-viewer[data-size=original] .full-image{width:auto;height:auto;max-width:none;max-height:none;object-fit:none;display:block;margin:0 auto}',
  '.full-controls{flex:none;display:flex;justify-content:center;gap:8px;padding:8px;background:#2d2f38}.full-controls button{margin:0}.full-controls a{padding:10px 16px;border:1px solid #767676;border-radius:3px;background:#efefef;color:inherit;text-decoration:none}',
  '.modal[data-mode=flip] .full-images{grid-template-columns:1fr}.modal[data-mode=flip] .full-image{grid-area:1/1}.modal[data-mode=flip][data-shown=panel] #full-compare,.modal[data-mode=flip][data-shown=compare] #full-panel{visibility:hidden}',
  '@media(max-width:1100px){.split{grid-template-columns:1fr}.split>section[aria-label=Comparison]{position:static}}',
  '@media(max-width:760px){main{padding:12px}.editor{grid-template-columns:1fr}.panels{position:static;flex-direction:row;max-height:none;overflow-x:auto}.panels a{flex:none;width:110px}}',
].join('');
export function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} · Image Creator</title><style>${STYLE}</style><script src="/assets/comparison.js" defer></script><script src="/assets/region.js" defer></script><script src="/assets/layers.js" defer></script><script src="/assets/layer-splitter.js" defer></script><script src="/assets/speech-positions.js" defer></script><script src="/assets/spinner.js" defer></script><script src="/assets/floor-scale.js" defer></script></head><body><main>${body}</main></body></html>`;
}
