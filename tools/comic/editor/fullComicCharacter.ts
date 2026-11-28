import { existsSync, readFileSync } from 'node:fs';
import { ALL_CHARACTERS_ARTIFACT } from '../navigation';
import { CHARACTER_MEASUREMENTS_FILE } from './characterMeasurements';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { writeFileAtomic } from '../fsutil';
import type { Panel } from '../panels';
import { COMIC_HEIGHT, COMIC_WIDTH, panelPixelSize } from '../stages/background';
import { FULL_BACKGROUND_FILE, layoutPanels, type Rect } from '../stages/stitch';
import { characterJsonName } from './characterStore';
import { PanelError } from './panelEditor';
import { contextDigests } from './promptReview';

export const fullComicSize = { width: COMIC_WIDTH, height: COMIC_HEIGHT };
export interface FullComicEdit { source: string; rect: Rect }

const fullRegionName = (image: string): string => image.replace(/\.png$/i, '.full-region.png');

const fitPanel = (image: Buffer, panel: Panel): Promise<Buffer> =>
  sharp(image).resize({ ...panelPixelSize(panel), fit: 'fill' }).png().toBuffer();

/** Copy RGBA rows directly so transparent pixels replace the old pixels too. */
export async function replaceRegions(canvas: Buffer | string, layers: { input: Buffer; rect: Rect }[]): Promise<Buffer> {
  const { data, info } = await sharp(canvas).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const { input, rect } of layers) {
    const region = await sharp(input).toColourspace('srgb').ensureAlpha().raw().toBuffer();
    const rowBytes = rect.width * info.channels;
    for (let row = 0; row < rect.height; row++) {
      const offset = ((rect.top + row) * info.width + rect.left) * info.channels;
      region.copy(data, offset, row * rowBytes, (row + 1) * rowBytes);
    }
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

/** The shared strip: the latest successful artwork, or the clean full background before the first edit. */
export const sharedArtworkPath = (dir: string): string =>
  existsSync(join(dir, ALL_CHARACTERS_ARTIFACT)) ? join(dir, ALL_CHARACTERS_ARTIFACT) : join(dir, FULL_BACKGROUND_FILE);

/** Snapshot the shared artwork as the edit target for one panel's request. */
export async function prepareFullComic(
  dir: string, panels: Panel[], index: number, source: string, _panelSources: string[], watched: string[],
): Promise<{ edit: FullComicEdit; context: Record<string, string | null> }> {
  const rects = layoutPanels(panels, COMIC_WIDTH, COMIC_HEIGHT);
  for (const [i, r] of rects.entries()) {
    if (r.left < 0 || r.top < 0 || r.width <= 0 || r.height <= 0 || r.left + r.width > COMIC_WIDTH || r.top + r.height > COMIC_HEIGHT) {
      throw new PanelError(`Panel ${i + 1} does not fit the full comic layout.`, 409);
    }
  }
  const context = contextDigests(dir, [...watched, FULL_BACKGROUND_FILE, ALL_CHARACTERS_ARTIFACT, CHARACTER_MEASUREMENTS_FILE, ...panels.map((_, i) => characterJsonName(i))]);
  const canvas = readFileSync(sharedArtworkPath(dir));
  const { width, height } = await sharp(canvas).metadata();
  if (width !== COMIC_WIDTH || height !== COMIC_HEIGHT) throw new PanelError('Regenerate the full background to match the comic canvas.', 409);
  writeFileAtomic(source, canvas);
  return { edit: { source, rect: rects[index] }, context: { ...context, ...contextDigests(dir, [basename(source)]) } };
}

/** Only the generated panel region is laid over the exact canvas used for the request. */
export async function compositeFullComic(edit: FullComicEdit, generated: string): Promise<Buffer> {
  const input = await sharp(generated).extract(edit.rect).png().toBuffer();
  return replaceRegions(edit.source, [{ input, rect: edit.rect }]);
}

/**
 * Build the next shared strip from only the selected rectangle of a held result into the latest shared strip. Everything else
 * (other panels, gutters) stays as it is now. A result is stale if its rectangle changed since the request.
 */
export async function prepareSharedArtwork(dir: string, edit: FullComicEdit, held: string): Promise<Buffer> {
  const current = sharedArtworkPath(dir);
  const region = (image: Buffer | string) => sharp(image).extract(edit.rect).ensureAlpha().raw().toBuffer();
  const [now, before] = await Promise.all([region(current), region(edit.source)]);
  if (!now.equals(before)) throw new PanelError('This panel changed since the request. Discard the result and generate again.', 409);
  const input = await sharp(held).extract(edit.rect).png().toBuffer();
  return replaceRegions(current, [{ input, rect: edit.rect }]);
}

/** Keep a native-resolution crop for later full-comic inputs and a panel-sized PNG for existing tools. */
export async function saveFullComicPanel(canvas: string, rect: Rect, panel: Panel, target: string, assertCurrent: () => void): Promise<void> {
  const region = await sharp(canvas).extract(rect).png().toBuffer();
  const image = await fitPanel(region, panel);
  assertCurrent();
  writeFileAtomic(fullRegionName(target), region);
  writeFileAtomic(target, image);
}
