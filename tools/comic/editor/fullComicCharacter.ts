import { readFileSync } from 'node:fs';
import { detailArtworkName, detailInputFiles, readSharedArtwork, replaceRegions } from '../detailStrip';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { writeFileAtomic } from '../fsutil';
import { loadPanels, type Panel } from '../panels';
import { characterFileName } from '../stages/character';
import { COMIC_HEIGHT, COMIC_WIDTH, panelPixelSize } from '../stages/background';
import { panelRect, readComicLayout, type Rect } from '../stages/stitch';
import { characterJsonName } from './characterStore';
import { PanelError } from './panelEditor';
import { contextDigests } from './promptReview';

export const fullComicSize = { width: COMIC_WIDTH, height: COMIC_HEIGHT };
export interface FullComicEdit { source: string; basis?: string; rect: Rect; canvasSize?: { width: number; height: number } }

const fullRegionName = (image: string): string => image.replace(/\.png$/i, '.full-region.png');

const fitPanel = (image: Buffer, panel: Panel): Promise<Buffer> =>
  sharp(image).resize({ ...panelPixelSize(panel), fit: 'fill' }).png().toBuffer();

/** Snapshot the shared artwork for continuity and later publication. */
export async function prepareFullComic(
  dir: string, panels: Panel[], index: number, source: string, basis: string, watched: string[], placement?: string,
): Promise<{ edit: FullComicEdit; context: Record<string, string | null> }> {
  const layout = readComicLayout(dir, panels);
  const fallback = detailArtworkName(dir) ? [] : panels.map((_, i) => characterFileName(i));
  const context = contextDigests(dir, [...watched, ...detailInputFiles(), ...fallback, ...panels.map((_, i) => characterJsonName(i))]);
  const canvas = await readSharedArtwork(dir, layout);
  const rect = panelRect(layout.panels[index]);
  const crop = placement ? readFileSync(placement) : await sharp(canvas).extract(rect).png().toBuffer();
  writeFileAtomic(source, canvas);
  writeFileAtomic(basis, crop);
  return { edit: { source, basis, rect, canvasSize: { width: layout.width, height: layout.height } }, context: { ...context, ...contextDigests(dir, [basename(source), basename(basis)]) } };
}

/** Paste the generated panel over the exact canvas used for the request. */
export async function compositeFullComic(edit: FullComicEdit, generated: string | Buffer, resize: boolean): Promise<Buffer> {
  const image = sharp(generated);
  if (!edit.basis) image.extract(edit.rect);
  else if (resize) image.resize(edit.rect.width, edit.rect.height, { fit: 'fill' });
  const input = await image.png().toBuffer();
  return replaceRegions(edit.source, [{ input, rect: edit.rect }]);
}

/**
 * Build the next shared strip from only the selected rectangle of a held result into the latest shared strip. Everything else
 * (other panels, gutters) stays as it is now. A result is stale if its rectangle changed since the request.
 */
export async function prepareSharedArtwork(dir: string, edit: FullComicEdit, held: string | Buffer): Promise<Buffer> {
  const { panels } = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const current = await readSharedArtwork(dir, readComicLayout(dir, panels));
  const region = (image: Buffer | string) => sharp(image).extract(edit.rect).ensureAlpha().raw().toBuffer();
  const [now, before] = await Promise.all([region(current), region(edit.source)]);
  if (!now.equals(before)) throw new PanelError('This panel changed since the request. Discard the result and generate again.', 409);
  const input = await sharp(held).extract(edit.rect).png().toBuffer();
  return replaceRegions(current, [{ input, rect: edit.rect }]);
}

/** Keep a native-resolution crop for later full-comic inputs and a panel-sized PNG for existing tools. */
export async function saveFullComicPanel(canvas: string | Buffer, rect: Rect, panel: Panel, target: string, assertCurrent: () => void): Promise<void> {
  const region = await sharp(canvas).extract(rect).png().toBuffer();
  const image = await fitPanel(region, panel);
  assertCurrent();
  writeFileAtomic(fullRegionName(target), region);
  writeFileAtomic(target, image);
}
