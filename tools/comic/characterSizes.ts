import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Reference-image root, relative to the repository root. */
export const REFERENCE_DIR = 'agent_docs/comic_notes/reference_images';
/** Project-level character heights, relative to the reference root. */
export const CHARACTER_SIZES_FILE = 'character/character_sizes.json';
export const POSES = ['standing', 'sitting'] as const;
export type Pose = typeof POSES[number];
/** Sitting height as a fraction of standing height when the config gives none. */
export const SITTING_RATIO = 0.72;

export interface CharacterSize {
  name: string;
  slug: string;
  standingCm: number;
  sittingCm: number;
  secondary?: boolean;
  /** Turnaround sheet (relative to the reference root) used as the identity/proportion reference. */
  turnaround: string;
}

export const characterSizeSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const defaultSittingCm = (standingCm: number): number => Math.round(standingCm * SITTING_RATIO);
export const heightCm = (size: CharacterSize, pose: Pose): number => pose === 'standing' ? size.standingCm : size.sittingCm;
export const AILAN_SLUG = 'ailan';
export const measurementSilhouette = (size: CharacterSize): Pick<CharacterSize, 'slug'> => size.secondary ? { slug: AILAN_SLUG } : size;

/** Validates the config text. Throws an Error naming the offending character. */
export function parseCharacterSizes(text: string): CharacterSize[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch (error) { throw new Error(`Character sizes config is not valid JSON: ${(error as Error).message}`); }
  const entries = (data as { characters?: Record<string, Record<string, unknown>> } | null)?.characters;
  if (!entries || typeof entries !== 'object' || Array.isArray(entries) || !Object.keys(entries).length) throw new Error('Character sizes config needs a non-empty "characters" object.');
  return Object.entries(entries).map(([name, raw]) => {
    const slug = characterSizeSlug(name);
    const positive = (key: string, value: unknown): number => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`Character "${name}": ${key} must be a positive number of cm (got ${JSON.stringify(value) ?? 'nothing'}).`);
      return value;
    };
    if (!slug) throw new Error(`Character "${name}" needs at least one letter or digit in its name.`);
    if (!raw || typeof raw !== 'object') throw new Error(`Character "${name}": expected an object with standingCm.`);
    const standingCm = positive('standingCm', raw.standingCm);
    const sittingCm = raw.sittingCm === undefined ? defaultSittingCm(standingCm) : positive('sittingCm', raw.sittingCm);
    const turnaround = typeof raw.turnaround === 'string' && raw.turnaround.trim() ? raw.turnaround.trim() : `character/${slug}/${slug}-turnaround-v1.png`;
    return { name, slug, standingCm, sittingCm, turnaround, ...(raw.secondary === true ? { secondary: true } : {}) };
  });
}

export function loadCharacterSizes(root: string): CharacterSize[] {
  const path = join(root, REFERENCE_DIR, CHARACTER_SIZES_FILE);
  let text: string;
  try { text = readFileSync(path, 'utf8'); } catch { throw new Error(`Character sizes config not found at ${REFERENCE_DIR}/${CHARACTER_SIZES_FILE}.`); }
  return parseCharacterSizes(text);
}

/** Silhouette path relative to the reference root (forward slashes; also the `/assets/references/` URL tail). */
export const silhouetteRef = (size: Pick<CharacterSize, 'slug'>, pose: Pose): string => `character/${size.slug}/${size.slug}-measure-${pose}.png`;
export const silhouettePath = (root: string, size: Pick<CharacterSize, 'slug'>, pose: Pose): string => join(root, REFERENCE_DIR, ...silhouetteRef(size, pose).split('/'));
