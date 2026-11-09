import { escape } from './views';
import type { LayerInfo } from './layerStore';

const assetUrl = (image: string) => `/assets/references/${image.split('/').map(encodeURIComponent).join('/')}`;

/** Outlines of every layer's region, positioned over the source image by the page script from data-layer-box. */
export function layerOutlines(layers: LayerInfo[]): string {
  return layers.map(l => `<div data-layer-box="${l.region.x},${l.region.y},${l.region.width},${l.region.height}" title="${escape(l.name)}" style="position:absolute;box-sizing:border-box;border:2px dashed #00c8ff;outline:1px solid #000;pointer-events:none"></div>`).join('');
}

/** The editable list of layers extracted from the selected source image. */
export function layerListView(source: string, layers: LayerInfo[]): string {
  if (!layers.length) return '<section class="layers"><h2>Layers</h2><p role="status">No layers have been extracted from this image yet.</p></section>';
  const original = `/assets/references/location/${source.split('/').map(encodeURIComponent).join('/')}`;
  const row = (l: LayerInfo) => `<li data-layer-row><style>[data-view-original][hidden],[data-view-layer][hidden]{display:none!important}</style><div class="layer-preview" data-view-state="layer" style="position:relative;display:block;max-width:100%;background:#888"><img data-view-original src="${escape(original)}" alt="Original ${escape(source)}" hidden style="display:block;max-width:100%"><img data-view-layer src="${escape(assetUrl(l.image))}" alt="${escape(l.name)}" style="display:block;max-width:100%"></div>`
    + `<span role="group" aria-label="View ${escape(l.name)}">View <button type="button" data-view-mode="layer">Layer</button> <button type="button" data-view-mode="original">Original</button> <button type="button" data-view-mode="both">Layer + Original</button></span>`
    + `<form method="post" action="/layer-splitter/layers/update" style="display:inline"><input type="hidden" name="source" value="${escape(source)}"><input type="hidden" name="slug" value="${escape(l.slug)}">`
    + `<label>Name<input name="name" value="${escape(l.name)}" required></label><label>Order<input name="order" type="number" min="1" step="1" value="${l.order}" required></label><button>Save</button></form>`
    + `<form method="post" action="/layer-splitter/layers/delete" style="display:inline"><input type="hidden" name="source" value="${escape(source)}"><input type="hidden" name="slug" value="${escape(l.slug)}"><button>Delete</button></form></li>`;
  return `<section class="layers"><h2>Layers</h2><ul>${layers.map(row).join('')}</ul></section>`;
}

export function confirmDeleteView(source: string, layer: LayerInfo): string {
  return `<nav><a href="/layer-splitter?source=${encodeURIComponent(source)}">← Back to the splitter</a></nav><h1>Delete layer?</h1>`
    + `<p role="alert">Delete layer "${escape(layer.name)}" (order ${layer.order}) from ${escape(source)}? Its image and data file will be removed permanently.</p>`
    + `<form method="post" action="/layer-splitter/layers/delete"><input type="hidden" name="source" value="${escape(source)}"><input type="hidden" name="slug" value="${escape(layer.slug)}"><input type="hidden" name="confirm" value="1"><button>Yes, delete layer</button> <a href="/layer-splitter?source=${encodeURIComponent(source)}">Cancel</a></form>`;
}
