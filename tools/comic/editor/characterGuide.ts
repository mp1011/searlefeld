import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { silhouettePath } from '../characterSizes';
import { writeFileAtomic } from '../fsutil';
import { guideImageName } from '../measureStore';
import type { MeasureRecord, MeasuredCharacter } from '../measureStore';
import { PanelError } from './panelEditor';
import { savedMeasure, splitMeasurable, measureHref } from './characterMeasure';

export { guideImageName };

/** This character's committed placement, when its panel was measured. */
export const measuredEntry = (record: MeasureRecord | undefined, name: string): MeasuredCharacter | undefined => record?.characters.find(c => c.name === name);

/** Throws a 409 pointing at Measure when the character is measurable but its panel has no committed measurement. */
export function requireMeasured(root: string, comicDir: string, comic: string, panelNumber: number, characters: { character: string }[], name: string): void {
  if (!splitMeasurable(root, characters).measurable.some(m => m.name === name)) return;
  if (!savedMeasure(root, comicDir, panelNumber - 1, characters)) throw new PanelError(`Measure panel ${panelNumber} before rendering ${name}: ${measureHref(comic, panelNumber)}`, 409);
}

const box = (c: MeasuredCharacter): string => `x=${Math.round(c.box.x)}, y=${Math.round(c.box.y)}, width=${Math.round(c.box.w)}, height=${Math.round(c.box.h)}`;

/** The measured size and place of `name` plus the others for context (text only, no guide image). Empty without a measurement. */
function measuredLines(record: MeasureRecord | undefined, name: string, size: { width: number; height: number }): string[] {
  const mine = measuredEntry(record, name);
  if (!record || !mine) return [];
  const others = record.characters.filter(c => c !== mine);
  return [
    `Measured size and placement (pixel coordinates in the ${size.width}x${size.height} image): ${name} is ${mine.pose}; their whole figure must fit the box ${box(mine)}, so they are ${Math.round(mine.heightPx)} px tall in total, with their feet at (${Math.round(mine.anchor.x)}, ${Math.round(mine.anchor.y)}).`,
    others.length ? `Other characters in this panel, for relative scale only (do not draw them unless they are already in the image): ${others.map(c => `${c.name} (${c.pose}) ${box(c)}`).join('; ')}.` : '',
  ];
}

/** Size text for revising the transparent extracted image, which is rescaled by `scale` when placed in the panel. Empty without a measurement. */
export function extractedSizeClause(record: MeasureRecord | undefined, name: string, size: { width: number; height: number }, scale = 1): string {
  const lines = measuredLines(record, name, size), mine = measuredEntry(record, name);
  if (!mine) return '';
  lines.push(scale === 1 ? 'Keep the character at this measured size: do not make them larger or smaller.' : `This image is rescaled by ${scale} when placed in the panel, so keep the character ${Math.round(mine.heightPx / scale)} px tall in this image (${Math.round(mine.heightPx)} px once placed): do not make them larger or smaller.`);
  return lines.filter(Boolean).join('\n');
}

/** The saved measurement's size text for a character, for revising its extracted image; empty when the panel is not measured. */
export const extractedPlacement = (root: string, comicDir: string, panelIndex: number, characters: { character: string }[], name: string, size: { width: number; height: number }, scale = 1): string =>
  extractedSizeClause(savedMeasure(root, comicDir, panelIndex, characters), name, size, scale);

/** Prompt text giving the measured size and place of `name` plus the others for context, and the role of the guide image. Empty without a measurement. */
export function placementClause(record: MeasureRecord | undefined, name: string, size: { width: number; height: number }, guidePath: string): string {
  if (!measuredEntry(record, name)) return '';
  return [
    ...measuredLines(record, name, size),
    `The guide image ${guidePath} is the scene with a translucent silhouette of ${name} showing where and how large they must be (other characters are outlined). It is a placement and size guide only: do not copy the silhouette or outlines into the output.`,
  ].filter(Boolean).join('\n');
}

const GUIDE_COLOUR = { r: 255, g: 0, b: 200 };

/** The background with this character's silhouette tinted over its box and the other characters' boxes outlined. */
export async function composeGuide(root: string, comicDir: string, background: string, record: MeasureRecord, name: string, size: { width: number; height: number }, sizes: Map<string, Parameters<typeof silhouettePath>[1]>): Promise<Buffer> {
  const mine = measuredEntry(record, name);
  if (!mine) throw new PanelError(`${name} has no measurement.`, 409);
  const slug = sizes.get(name);
  if (!slug) throw new PanelError(`${name} has no silhouette.`, 409);
  const w = Math.max(1, Math.round(mine.box.w)), h = Math.max(1, Math.round(mine.box.h));
  const { data } = await sharp(silhouettePath(root, slug, mine.pose)).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let k = 0; k < data.length; k += 4) { data[k] = GUIDE_COLOUR.r; data[k + 1] = GUIDE_COLOUR.g; data[k + 2] = GUIDE_COLOUR.b; data[k + 3] = Math.round(data[k + 3] * 0.65); }
  const left = Math.round(mine.box.x), top = Math.round(mine.box.y);
  // Clip the tinted silhouette to the panel (composite cannot place pixels outside the base).
  const cx = Math.max(0, -left), cy = Math.max(0, -top), cw = Math.min(w, size.width - left) - cx, ch = Math.min(h, size.height - top) - cy;
  const layers: OverlayOptions[] = [];
  if (cw > 0 && ch > 0) layers.push({ input: await sharp(data, { raw: { width: w, height: h, channels: 4 } }).extract({ left: cx, top: cy, width: cw, height: ch }).png().toBuffer(), left: left + cx, top: top + cy });
  const rects = record.characters.filter(c => c !== mine).map(c => `<rect x="${c.box.x}" y="${c.box.y}" width="${c.box.w}" height="${c.box.h}" fill="none" stroke="#00e5ff" stroke-width="3" stroke-dasharray="10 6"/>`).join('');
  if (rects) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}">${rects}</svg>`), left: 0, top: 0 });
  return sharp(readFileSync(background)).resize(size.width, size.height, { fit: 'fill' }).removeAlpha().composite(layers).png().toBuffer();
}

/** Map of panel character name to its size entry (for silhouette lookup). */
export const sizeLookup = (root: string, characters: { character: string }[]): Map<string, Parameters<typeof silhouettePath>[1]> =>
  new Map(splitMeasurable(root, characters).measurable.map(m => [m.name, m.size]));

/** Whether the guide image exists on disk. */
export const guideExists = (comicDir: string, panel: number, name: string): boolean => existsSync(join(comicDir, guideImageName(panel, name)));

/** Writes the guide image and returns the prompt clause for a measured character; empty (and no file) when the panel is not measured. */
export async function preparePlacement(root: string, comicDir: string, panelIndex: number, characters: { character: string }[], name: string, size: { width: number; height: number }, background: string): Promise<string> {
  const record = savedMeasure(root, comicDir, panelIndex, characters);
  if (!record || !measuredEntry(record, name)) return '';
  const path = join(comicDir, guideImageName(panelIndex, name));
  writeFileAtomic(path, await composeGuide(root, comicDir, background, record, name, size, sizeLookup(root, characters)));
  return placementClause(record, name, size, path);
}
