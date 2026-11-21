import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './fsutil';
import { POSES, type Pose } from './characterSizes';
import type { Pt } from './floorScale';

/** One character's committed placement, in panel pixels. */
export interface MeasuredCharacter {
  name: string;
  pose: Pose;
  anchor: Pt;
  box: { x: number; y: number; w: number; h: number };
  heightPx: number;
}
export interface MeasureRecord { updated: string; characters: MeasuredCharacter[] }

/** `NN_measure.json`, numbered like the panel's background files (0-based index). */
export const measureJsonName = (index: number): string => `${String(index).padStart(2, '0')}_measure.json`;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const validEntry = (c: Partial<MeasuredCharacter> | null): c is MeasuredCharacter => !!c && typeof c.name === 'string'
  && (POSES as readonly string[]).includes(c.pose as string) && !!c.anchor && finite(c.anchor.x) && finite(c.anchor.y)
  && !!c.box && [c.box.x, c.box.y, c.box.w, c.box.h].every(finite) && finite(c.heightPx);

/** The saved measurement, or undefined when missing, corrupt, or recorded for different characters than `names`. */
export function readMeasure(comicDir: string, index: number, names: string[]): MeasureRecord | undefined {
  try {
    const data = JSON.parse(readFileSync(join(comicDir, measureJsonName(index)), 'utf8')) as Partial<MeasureRecord> | null;
    if (!data || typeof data.updated !== 'string' || !Array.isArray(data.characters) || data.characters.length !== names.length) return undefined;
    if (!data.characters.every((c, i) => validEntry(c) && c.name === names[i])) return undefined;
    return data as MeasureRecord;
  } catch { return undefined; }
}

/** Guide image for one character's measured render: `NN_character_<slug>_guide.png`. */
export const guideImageName = (index: number, character: string): string => `${String(index).padStart(2, '0')}_character_${character.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}_guide.png`;

/** Removes the panel's guide images (they depend on the measurement). */
export function removeGuides(comicDir: string, index: number): void {
  const prefix = `${String(index).padStart(2, '0')}_character_`;
  try { for (const f of readdirSync(comicDir)) if (f.startsWith(prefix) && f.endsWith('_guide.png')) rmSync(join(comicDir, f), { force: true }); } catch { /* No directory: nothing to remove. */ }
}

export function writeMeasure(comicDir: string, index: number, record: MeasureRecord): void {
  removeGuides(comicDir, index);
  writeFileAtomic(join(comicDir, measureJsonName(index)), `${JSON.stringify(record, null, 2)}\n`);
}

export function removeMeasure(comicDir: string, index: number): void {
  rmSync(join(comicDir, measureJsonName(index)), { force: true });
  removeGuides(comicDir, index);
}
