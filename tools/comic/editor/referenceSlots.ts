import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { writeFileAtomic } from '../fsutil';
import type { RequestImage } from './imageRequest';

export const REFERENCE_SLOTS = [
  { id: 'basis', button: 'Basis', role: 'Basis Image' },
  { id: 'measurement', button: 'Measurement', role: 'Character Measurement' },
  { id: 'character', button: 'Character', role: 'Character Reference' },
  { id: 'object', button: 'Object', role: 'Object Reference' },
] as const;

export const DETAIL_REFERENCE_SLOTS = [
  { id: 'basis', button: 'Background with Characters', role: 'Background with Characters' },
  { id: 'clean-background', button: 'Background without Characters', role: 'Background without Characters' },
  ...REFERENCE_SLOTS.slice(2),
] as const;

export const PANEL_REFERENCE_SLOTS = [
  { id: 'basis', button: 'Panel Basis Image', role: 'Panel Basis Image' },
  { id: 'full-comic', button: 'Full Comic', role: 'Full Comic' },
  ...REFERENCE_SLOTS.slice(1).map(slot => ({ ...slot, button: slot.role })),
] as const;

export const emptySlotRole = (role: string): string => `${role}: supplemental image`;

export function referenceSlot(image: RequestImage, index?: number) {
  if (index === 0) return 'basis';
  const role = image.role.toLowerCase();
  return [...DETAIL_REFERENCE_SLOTS, ...REFERENCE_SLOTS, ...PANEL_REFERENCE_SLOTS].find(slot => role.startsWith(`${slot.role.toLowerCase()}:`))?.id
    ?? (/character measurements|placement guide/.test(role) ? 'measurement'
      : /identity reference|expression reference|cast scale/i.test(role) || /[/\\]reference_images[/\\]character[/\\]/i.test(image.path) ? 'character' : 'object');
}

/** Fit each source in a separate tile, keeping its aspect ratio and reading order. */
export async function referenceSheet(dir: string, inputs: RequestImage[], role: string, temporary: string[], fixedColumns?: number): Promise<RequestImage> {
  const describe = ({ path, role }: RequestImage) => role === 'visual reference from user instruction' ? `${role} (${basename(path)})` : role;
  if (inputs.length === 1 && fixedColumns === undefined) return { path: inputs[0].path, role: `${role}: ${describe(inputs[0])}` };
  const columns = fixedColumns ?? Math.ceil(Math.sqrt(inputs.length));
  const rows = Math.ceil(inputs.length / columns);
  const size = Math.floor(2400 / columns);
  const tiles = await Promise.all(inputs.map(async ({ path }, i) => ({
    input: await sharp(path).rotate().resize(size - 8, size - 8, { fit: 'contain', background: '#ffffff' }).png().toBuffer(),
    left: (i % columns) * size + 4,
    top: Math.floor(i / columns) * size + 4,
  })));
  const buffer = await sharp({ create: { width: columns * size, height: rows * size, channels: 3, background: '#c0c0c0' } }).composite(tiles).png().toBuffer();
  const path = join(dir, `${randomUUID()}.reference-sheet.png`);
  temporary.push(path);
  writeFileAtomic(path, buffer);
  const legend = inputs.map((image, i) => `tile ${i + 1} = ${describe(image)}`).join('; ');
  return { path, role: `${role}: ${columns} columns, read left to right and top to bottom. ${legend}` };
}
