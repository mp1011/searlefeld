import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { loadPanels } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize } from '../stages/background';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { listLayers } from './layerStore';
import type { CropRegion } from './cropMath';
import { sourceLayerDir } from './layerExtract';
import { readBackgroundRecord } from './backgroundCrop';
import { sourceImagePath } from './characterOnepass';
import { extractedImageName, type CharacterTransform, onepassImageName, overlayImageName, readCharacterRecord, writeCharacterEntry } from './characterStore';

/** Where the extracted image goes over the source: scaled about its own top-left corner, then moved by (dx, dy). Defaults to untransformed. */
export type OverlayTransform = Partial<CharacterTransform>;

/** Prompt asking the agent to lift only the character, their shadows and environmental deformations out of the one-pass image. */
export function extractPrompt(width: number, height: number, onepass: string, destination: string): string {
  return [
    `Using the comic image ${onepass}, produce a ${width}x${height} pixel PNG (the same size) with a fully transparent background that contains only the drawn character, their cast or contact shadows, and any environmental deformations they cause (such as a cushion compressing under their weight).`,
    'Everything else in the image must be fully transparent. Keep the character, shadows and deformations pixel-for-pixel as drawn in the source image, in the same position. Shadows and deformations may be partially transparent so they blend over the original scene.',
    'Include no background, speech bubbles or text.',
    'The PNG must have an alpha channel.',
    `Store the result as a PNG in ${destination}.`,
  ].join('\n');
}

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
 * Runs the agent to extract one character from its one-pass image, then builds the overlay itself. Both files are published together
 * after validation; any failure leaves earlier files unchanged.
 */
export async function extractCharacter(root: string, comic: string, panelNumber: number, charIndex: number, codex: Codex): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is not in the Render phase.', 409);
  const onepass = join(dir, onepassImageName(i, name));
  if (!existsSync(onepass)) throw new PanelError('Render the character before extracting it.', 409);
  const front = frontLayerPaths(root, dir, i, entry.layerOrder);
  const temp = join(dir, `${randomUUID()}.extracted.png`), onepassCopy = join(dir, `${randomUUID()}.onepass.png`);
  try {
    writeFileAtomic(onepassCopy, readFileSync(onepass));
    const size = panelPixelSize(panel);
    const result = await codex.runNonInteractive(dir, extractPrompt(size.width, size.height, onepassCopy, temp), { generates: temp });
    if (result.exitCode !== 0) throw new Error(`Extraction failed (exit ${result.exitCode}): ${result.output}`);
    if (!existsSync(temp)) throw new Error('The agent did not write the extracted image.');
    const extracted = readFileSync(temp);
    const meta = await sharp(extracted).metadata();
    if (meta.width !== size.width || meta.height !== size.height) throw new Error('Extracted image dimensions must match the panel.');
    if (!await hasTransparency(extracted)) throw new Error('The extracted image has no transparency: the character was not separated from the background.');
    const overlay = await overlayComposite(sourceImagePath(dir, i, count, charIndex), temp, front, {}, readBackgroundRecord(dir, i)?.region);
    const latest = readCharacterRecord(dir, i, count).characters[charIndex];
    if (latest.stage !== 'render') throw new Error('The character left the Render phase during extraction. Retry.');
    writeFileAtomic(join(dir, extractedImageName(i, name)), extracted);
    writeFileAtomic(join(dir, overlayImageName(i, name)), overlay);
    { const { transform: _reset, ...kept } = latest; writeCharacterEntry(dir, i, count, charIndex, { ...kept, image: 'extracted' }); }
  } finally { for (const f of [temp, onepassCopy]) rmSync(f, { force: true }); }
}
