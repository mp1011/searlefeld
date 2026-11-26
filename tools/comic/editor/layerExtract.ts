import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import sharp from 'sharp';
import { writeFileAtomic } from '../fsutil';
import { PanelError } from './panelEditor';
import { checkLayer, failedChecks, type LayerBox, type LayerCheck } from './layerChecks';
import { LOCATION_DIR, type SplitRequest } from './layerSplitterView';
import type { ImageRequestFields } from './imageRequest';

export const LAYERS_DIR = 'agent_docs/comic_notes/reference_images/location_layers';
/** Scratch folder for the agent's working files (gitignored). */
export const WORK_DIR = 'tmp/layer-splitter';

export interface LayerRecord { source: string; name: string; order: number; region: LayerBox; prompt: string; created: string }

export const layerSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Folder holding every layer extracted from one source image. */
export const sourceLayerDir = (root: string, source: string) =>
  join(root, LAYERS_DIR, ...parse(source).dir.split('/').filter(Boolean), parse(source).name);

/** Image and JSON live in one folder per source image and share a basename, differing only by extension. */
export function layerPaths(root: string, source: string, name: string) {
  const slug = layerSlug(name);
  if (!slug) throw new PanelError('Layer name needs at least one letter or digit.', 400);
  const dir = sourceLayerDir(root, source);
  return { dir, png: join(dir, `${slug}.png`), json: join(dir, `${slug}.json`) };
}

/** Layer names are unique per source; names differing only in case or punctuation collide too. */
export function assertNameFree(root: string, source: string, name: string): void {
  const { dir, json } = layerPaths(root, source, name);
  const taken = existsSync(json) || (existsSync(dir) && readdirSync(dir).some(file => file.endsWith('.json') && (() => {
    try { return (JSON.parse(readFileSync(join(dir, file), 'utf8')) as LayerRecord).name.trim().toLowerCase() === name.trim().toLowerCase(); } catch { return false; }
  })()));
  if (taken) throw new PanelError(`A layer named "${name}" already exists for ${source}. Choose another name.`, 409);
}

/** Template fields for extracting one layer; the layer's name is the subject and the user's text is the instruction. */
export function layerRequestFields(request: SplitRequest, box: LayerBox, size: { width: number; height: number }, failed: LayerCheck[] = []): ImageRequestFields {
  return {
    operation: 'layer', subject: `the "${request.name}" layer`, region: box, panelNumber: 0, comicTitle: '', panelDescription: '', panelWidth: 0, panelHeight: 0,
    imageWidth: size.width, imageHeight: size.height, characters: [], otherCharacters: [], frontLayers: [], comicRules: '',
    userInstruction: request.prompt.trim(), ...(failed.length ? { failedChecks: failed.map(c => `${c.name}: ${c.detail}`) } : {}),
  };
}

/** Source image facts shared by literal extraction and the reviewed generation flow. */
export async function layerSource(root: string, request: SplitRequest) {
  const sourcePath = join(root, LOCATION_DIR, request.source);
  const meta = await sharp(sourcePath).metadata();
  const size = { width: meta.width!, height: meta.height! };
  const box: LayerBox = { x: request.x, y: request.y, width: request.width, height: request.height };
  return { sourcePath, size, box };
}

export const layerRecord = (request: SplitRequest, box: LayerBox): LayerRecord =>
  ({ source: request.source, name: request.name, order: request.order, region: box, prompt: request.prompt.trim() ? request.prompt : '', created: new Date().toISOString() });

/** Blank-text extraction: the rectangle is taken literally with no agent, preparation or review. */
export async function extractLiteralLayer(root: string, request: SplitRequest): Promise<{ png: string; json: string }> {
  assertNameFree(root, request.source, request.name);
  const { sourcePath, size, box } = await layerSource(root, request);
  return saveLayer(root, request, layerRecord(request, box), await literalRegionLayer(sourcePath, box, size));
}

/** The automatic checks a generated result must pass before it may be saved. */
export async function layerFailures(sourcePath: string, candidate: string, box: LayerBox): Promise<LayerCheck[]> {
  if (!existsSync(candidate)) return [{ name: 'size', passed: false, detail: `No image was saved to ${candidate}.` }];
  return failedChecks(await checkLayer(sourcePath, candidate, box).catch(error => [{ name: 'size' as const, passed: false, detail: `The result is not a readable image: ${(error as Error).message}` }]));
}

/** Same-size transparent PNG holding the source's pixels inside `box` unchanged (no agent involved). */
async function literalRegionLayer(sourcePath: string, box: LayerBox, size: { width: number; height: number }): Promise<Buffer> {
  const x = Math.min(box.x, size.width), y = Math.min(box.y, size.height);
  const width = Math.min(box.width, size.width - x), height = Math.min(box.height, size.height - y);
  if (width < 1 || height < 1) throw new PanelError('The selected rectangle lies outside the source image.', 400);
  const piece = await sharp(sourcePath).ensureAlpha().extract({ left: x, top: y, width, height }).png().toBuffer();
  return sharp({ create: { width: size.width, height: size.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: piece, left: x, top: y, blend: 'over' }]).png().toBuffer();
}

/** Re-checks the name, then writes the PNG (via a `.tmp` rename) and the JSON. */
export function saveLayer(root: string, request: SplitRequest, record: LayerRecord, image: Buffer): { png: string; json: string } {
  assertNameFree(root, request.source, request.name);
  const { dir, png, json } = layerPaths(root, request.source, request.name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${png}.tmp`, image);
  renameSync(`${png}.tmp`, png);
  writeFileAtomic(json, JSON.stringify(record, null, 2) + '\n');
  return { png, json };
}
