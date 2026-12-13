import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileDigest } from '../fsutil';
import { confinedFile } from './app';
import { PanelError } from './panelEditor';
import { REFERENCE_ROOT } from './referenceChoice';
import { referenceUrl } from './referenceCompare';

export const ANONYMOUS_REFERENCE_FOLDER = 'character/background/anonymous';
const LIBRARY = `${REFERENCE_ROOT}/${ANONYMOUS_REFERENCE_FOLDER}`;
export const ANONYMOUS_STANCES = ['stand', 'sit'] as const;
type Stance = typeof ANONYMOUS_STANCES[number];
type StanceImage = { ref: string; version: string };
export interface AnonymousCharacter {
  identifier: string;
  stand: StanceImage;
  sit: StanceImage;
}
type Slot = { key: string; stem: string; revision: string; files: Partial<Record<Stance, StanceImage>> };

export function anonymousIdentifier(value: string): string | undefined {
  const id = value.trim();
  if (/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id)) return id.toLowerCase();
}

function requireIdentifier(value: string): string {
  const id = anonymousIdentifier(value);
  if (!id) throw new PanelError('Enter an identifier of 1–64 characters using letters, numbers, underscores or hyphens, starting with a letter or number. System names are reserved.', 400);
  return id;
}

/** Walk existing ancestors before creating directories, including the reference root itself. */
function directory(root: string, path: string, create = false): string | undefined {
  let current = resolve(root);
  for (const segment of path.split('/')) {
    current = join(current, segment);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (entry) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw new PanelError('The anonymous character folder is unavailable or redirected.', 409);
    } else if (create) mkdirSync(current, { recursive: true });
    else return undefined;
  }
  return current;
}

export const anonymousScratchDirectory = (root: string) => directory(root, 'tmp', true)!;

type Entry = { name: string; stem: string; stance: Stance; regular: boolean };
function scan(root: string): Map<string, Entry[]> {
  const dir = directory(root, LIBRARY);
  const groups = new Map<string, Entry[]>();
  if (!dir) return groups;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const match = /^([a-z0-9][a-z0-9_-]*)_(stand|sit)\.png$/i.exec(entry.name);
    if (!match) continue;
    const stem = match[1];
    const id = anonymousIdentifier(stem);
    if (!id) continue;
    const stance = match[2].toLowerCase() as Stance;
    const group = groups.get(id) ?? [];
    group.push({ name: entry.name, stem, stance, regular: entry.isFile() });
    groups.set(id, group);
  }
  return groups;
}

const stanceName = (stem: string, stance: Stance) => `${stem}_${stance}.png`;
function resolveSlot(root: string, id: string, entries: Entry[] = []): Slot {
  const stem = entries[0]?.stem ?? id;
  const library = join(root, REFERENCE_ROOT);
  const files: Slot['files'] = {};
  for (const { name, stem: existingStem, stance, regular } of entries) {
    if (existingStem !== stem || files[stance] || name !== stanceName(stem, stance)) {
      throw new PanelError('This identifier has ambiguous filenames in the anonymous character library.', 409);
    }
    const ref = `${ANONYMOUS_REFERENCE_FOLDER}/${name}`;
    const path = regular && confinedFile(library, ref);
    if (!path || !lstatSync(join(library, ref), { throwIfNoEntry: false })?.isFile()) {
      throw new PanelError('An anonymous character destination is outside the library or is not a regular file.', 409);
    }
    files[stance] = { ref, version: fileDigest(path) };
  }
  const revision = entries.length
    ? createHash('sha256').update(JSON.stringify(ANONYMOUS_STANCES.map(stance => files[stance]))).digest('hex')
    : '';
  return { key: id, stem, files, revision };
}

export function anonymousSlot(root: string, identifier: string): Slot {
  const id = requireIdentifier(identifier);
  return resolveSlot(root, id, scan(root).get(id));
}

function availableSlots(root: string): Slot[] {
  return [...scan(root)].sort(([a], [b]) => a.localeCompare(b)).flatMap(([id, entries]) => {
    try { return [resolveSlot(root, id, entries)]; }
    catch (error) {
      if (error instanceof PanelError) return [];
      throw error;
    }
  });
}

function completePair({ stem, files: { stand, sit } }: Slot): AnonymousCharacter | undefined {
  if (stand && sit) return { identifier: stem, stand, sit };
}

export function listAnonymousCharacters(root: string): AnonymousCharacter[] {
  return availableSlots(root).map(completePair).filter(pair => pair !== undefined);
}

export function anonymousFormState(root: string, identifier: string) {
  const slots = availableSlots(root);
  const key = anonymousIdentifier(identifier);
  const selected = slots.find(slot => slot.key === key);
  return {
    revisions: Object.fromEntries(slots.map(({ key, revision }) => [key, revision])),
    revision: selected?.revision ?? '',
    pair: selected && completePair(selected),
  };
}

export const anonymousImageUrl = ({ ref, version }: StanceImage) => referenceUrl(ref, version);

export function publishAnonymousPair(root: string, identifier: string, revision: string, images: Record<Stance, Buffer>): void {
  const id = requireIdentifier(identifier);
  const dir = directory(root, LIBRARY, true)!;
  // The directory is an exclusive reservation and keeps both backups on the same filesystem.
  const work = join(dir, `.save-${id}`);
  mkdirSync(work);
  let keepBackups = false;
  try {
    const current = assertAnonymousSlot(root, id, revision);
    const targets = ANONYMOUS_STANCES.map(stance => {
      const filename = stanceName(current.stem, stance);
      return { target: join(dir, filename), next: join(work, filename), backup: join(work, `${stance}.previous`), stance };
    });
    for (const { target, next, backup, stance } of targets) {
      if (current.files[stance]) writeFileSync(backup, readFileSync(target), { flag: 'wx' });
      writeFileSync(next, images[stance], { flag: 'wx' });
    }
    const installed: typeof targets = [];
    assertAnonymousSlot(root, id, revision);
    try {
      for (const item of targets) {
        renameSync(item.next, item.target);
        installed.push(item);
      }
    } catch (error) {
      try {
        for (const { target, backup, stance } of installed.reverse()) {
          if (current.files[stance]) renameSync(backup, target);
          else rmSync(target);
        }
      } catch {
        keepBackups = true;
        throw new Error(`The pair could not be restored. The previous images are backed up in ${work}.`);
      }
      throw error;
    }
  } finally {
    if (!keepBackups) rmSync(work, { recursive: true, force: true });
  }
}

export function assertAnonymousSlot(root: string, identifier: string, revision: string): Slot {
  const current = anonymousSlot(root, identifier);
  if (current.revision !== revision) throw new Error('This identifier changed during generation. Review the current images and generate again.');
  return current;
}
