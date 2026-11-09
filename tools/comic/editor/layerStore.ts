import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { sourceLayerDir, type LayerRecord } from './layerExtract';
import { LOCATION_DIR } from './layerSplitterView';
import { writeFileAtomic } from '../fsutil';

export interface LayerInfo extends LayerRecord {
  /** Basename shared by the layer's PNG and JSON. */
  slug: string;
  /** Path of the PNG under the reference_images folder, for /assets/references/. */
  image: string;
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function layerDir(root: string, source: string): string {
  if (!confined(join(root, LOCATION_DIR), source)) throw new PanelError('Choose a source image from the location reference folder.', 400);
  return sourceLayerDir(root, source);
}

/** Layers extracted from one source image (never another's), lowest order first. Unreadable records are skipped. */
export function listLayers(root: string, source: string): LayerInfo[] {
  let dir: string;
  try { dir = layerDir(root, source); } catch { return []; }
  if (!existsSync(dir)) return [];
  const rel = `location_layers/${source.replace(/\.[^./]+$/, '')}`;
  const layers: LayerInfo[] = [];
  for (const file of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    const slug = file.slice(0, -'.json'.length);
    if (!SLUG.test(slug) || !existsSync(join(dir, `${slug}.png`))) continue;
    try {
      const record = JSON.parse(readFileSync(join(dir, file), 'utf8')) as LayerRecord;
      if (record.source === source && typeof record.name === 'string') layers.push({ ...record, slug, image: `${rel}/${slug}.png` });
    } catch { /* skip corrupt record */ }
  }
  return layers.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function find(root: string, source: string, slug: string): LayerInfo {
  const layer = listLayers(root, source).find(l => l.slug === slug);
  if (!layer) throw new PanelError('That layer no longer exists.', 404);
  return layer;
}

/** Renames and/or reorders a layer in its JSON; the PNG/JSON basename stays, so the pair rule holds. */
export function updateLayer(root: string, source: string, slug: string, name: string, order: string): void {
  const layer = find(root, source, slug);
  name = name.trim();
  if (!name) throw new PanelError('Layer name is required.', 400);
  if (!/^\d+$/.test(order.trim()) || Number(order) < 1) throw new PanelError('Layer order must be a whole number of at least 1 (0 is the background itself).', 400);
  const clash = listLayers(root, source).find(l => l.slug !== slug && sameName(l.name, name));
  if (clash) throw new PanelError(`A layer named "${name}" already exists for ${source}. Choose another name.`, 409);
  const { slug: _slug, image: _image, ...record } = layer;
  writeFileAtomic(join(layerDir(root, source), `${slug}.json`), JSON.stringify({ ...record, name, order: Number(order) }, null, 2) + '\n');
}

/** Removes both the PNG and the JSON. */
export function deleteLayer(root: string, source: string, slug: string): void {
  find(root, source, slug);
  const dir = layerDir(root, source);
  rmSync(join(dir, `${slug}.png`), { force: true });
  rmSync(join(dir, `${slug}.json`), { force: true });
}
