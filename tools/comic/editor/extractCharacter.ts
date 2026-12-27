import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { loadPanels } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize } from '../stages/background';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { listLayers } from './layerStore';
import type { CropRegion } from './cropMath';
import { sourceLayerDir } from './layerExtract';
import { backgroundJsonName, readBackgroundRecord } from './backgroundCrop';
import { contextDigests } from './promptReview';
import { renderImagePrompt, type ImageRequestFields } from './imageRequest';
import { sourceImagePath, type OnepassPlan } from './characterOnepass';
import { extractedImageName, type CharacterTransform, onepassImageName, overlayImageName, readCharacterRecord, writeCharacterEntry } from './characterStore';

/** Where the extracted image goes over the source: scaled about its own top-left corner, then moved by (dx, dy). Defaults to untransformed. */
export type OverlayTransform = Partial<CharacterTransform>;

/** Composites `extractedPath` over `sourcePath`, then each front layer (ordered back to front) on top. Pure: writes nothing. */
export async function overlayComposite(sourcePath: string, extractedPath: string, frontLayers: string[], transform: OverlayTransform = {}, region?: CropRegion): Promise<Buffer> {
  const source = sharp(sourcePath).ensureAlpha();
  const { width, height } = await source.metadata();
  const scale = transform.scale ?? 1, dx = Math.round(transform.dx ?? 0), dy = Math.round(transform.dy ?? 0);
  const meta = await sharp(extractedPath).metadata();
  const w = Math.max(1, Math.round(meta.width! * scale)), h = Math.max(1, Math.round(meta.height! * scale));
  let placed = await (scale === 1 ? sharp(extractedPath).ensureAlpha() : sharp(extractedPath).ensureAlpha().resize(w, h, { fit: 'fill' })).png().toBuffer();
  // Clip to the source bounds: sharp refuses overlays that extend past (or start before) the base image.
  const left = Math.max(0, dx), top = Math.max(0, dy);
  const right = Math.min(width!, dx + w), bottom = Math.min(height!, dy + h);
  let base: Buffer;
  if (right <= left || bottom <= top) base = await source.png().toBuffer();
  else {
    if (left !== dx || top !== dy || right !== dx + w || bottom !== dy + h) placed = await sharp(placed).extract({ left: left - dx, top: top - dy, width: right - left, height: bottom - top }).png().toBuffer();
    base = await source.composite([{ input: placed, left, top }]).png().toBuffer();
  }
  if (!frontLayers.length) return base;
  // Layers live in the background source's coordinates; bring each to panel space (crop to the region, scale to the base) like the background render does.
  const fitted = await Promise.all(frontLayers.map(async path => {
    let layer = sharp(path).ensureAlpha();
    if (region) layer = sharp(await layer.extract({ left: region.x, top: region.y, width: region.width, height: region.height }).png().toBuffer());
    return layer.resize(width!, height!, { fit: 'fill' }).png().toBuffer();
  }));
  return sharp(base).composite(fitted.map(input => ({ input }))).png().toBuffer();
}

/** Background layers above `layerOrder` (the character is drawn in front of its own layer; none when 0), ordered back to front, as file paths. */
export function frontLayerPaths(root: string, dir: string, panelIndex: number, layerOrder: number): string[] {
  const record = readBackgroundRecord(dir, panelIndex);
  return record ? listLayers(root, record.source).filter(l => layerOrder > 0 && l.order > layerOrder).sort((a, b) => a.order - b.order)
    .map(l => join(sourceLayerDir(root, record.source), `${l.slug}.png`)) : [];
}

/** True when the image has at least one pixel that is not fully opaque. */
async function hasTransparency(image: Buffer): Promise<boolean> {
  const { data } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let k = 3; k < data.length; k += 4) if (data[k] < 255) return true;
  return false;
}

/**
 * Local ingredients for extracting one character from its one-pass image: a retained copy of the source as the edit target.
 * The generation agent runs only after prompt review; nothing is published here.
 */
export async function prepareExtraction(root: string, comic: string, panelNumber: number, charIndex: number): Promise<OnepassPlan> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  if (panel.characters[charIndex].overlayOnly) throw new PanelError('This character is marked Overlay Only.', 422);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is not in the Render phase.', 409);
  const onepassName = onepassImageName(i, name), onepass = join(dir, onepassName);
  if (!existsSync(onepass)) throw new PanelError('Render the character before extracting it.', 409);
  const temp = join(dir, `${randomUUID()}.extracted.png`), onepassCopy = join(dir, `${randomUUID()}.onepass.png`);
  const pad = String(i).padStart(2, '0');
  try {
    writeFileAtomic(onepassCopy, readFileSync(onepass));
    const size = panelPixelSize(panel);
    const request: ImageRequestFields = {
      operation: 'extract', subject: name, panelNumber, comicTitle: loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).title,
      panelDescription: '', panelWidth: panel.width, panelHeight: panel.height, imageWidth: size.width, imageHeight: size.height,
      characters: [], otherCharacters: [], frontLayers: [], comicRules: '', userInstruction: '',
    };
    const watched = ['panels.json', 'status.json', `${pad}_character.json`, backgroundJsonName(i), onepassName, sourceImagePath(dir, i, panel.characters, charIndex).slice(dir.length + 1)];
    return {
      prompt: renderImagePrompt(request), request, available: [], destination: temp, temporaryInputs: [onepassCopy],
      inputs: [{ path: onepassCopy, role: 'edit target: one-pass character image to extract from' }], context: contextDigests(dir, watched),
    };
  } catch (error) { rmSync(onepassCopy, { force: true }); throw error; }
}

/** Validates a generated extraction, builds the overlay and publishes both together; any failure leaves earlier files unchanged. */
export async function publishExtraction(root: string, comic: string, panelNumber: number, charIndex: number, temp: string, assertCurrent?: () => void): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (!existsSync(temp)) throw new Error('The agent did not write the extracted image.');
  const extracted = readFileSync(temp), size = panelPixelSize(panel);
  const meta = await sharp(extracted).metadata();
  if (meta.width !== size.width || meta.height !== size.height) throw new Error('Extracted image dimensions must match the panel.');
  if (!await hasTransparency(extracted)) throw new Error('The extracted image has no transparency: the character was not separated from the background.');
  const overlay = await overlayComposite(sourceImagePath(dir, i, panel.characters, charIndex), temp, frontLayerPaths(root, dir, i, entry.layerOrder), {}, readBackgroundRecord(dir, i)?.region);
  const latest = readCharacterRecord(dir, i, count).characters[charIndex];
  if (latest.stage !== 'render') throw new Error('The character left the Render phase during extraction. Retry.');
  assertCurrent?.();
  writeFileAtomic(join(dir, extractedImageName(i, name)), extracted);
  writeFileAtomic(join(dir, overlayImageName(i, name)), overlay);
  { const { transform: _reset, ...kept } = latest; writeCharacterEntry(dir, i, count, charIndex, { ...kept, image: 'extracted' }); }
}
