import { createHash, randomUUID } from 'node:crypto';
import { closeSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, posix } from 'node:path';
import { COMIC_SRC_DIR } from '../scaffold';
import { characterFileName } from '../stages/character';
import { PanelError } from './panelEditor';
import { REFERENCE_ROOT } from './referenceChoice';

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const NUMBERED_PNG = /^(\d{3,})\.png$/;
export const ORIGINAL = 'original';
export const BACKUP = '000.png';
export type RevisionSource = 'reference' | 'panel';

export function editableReference(id: string): boolean {
  const lower = id.toLowerCase();
  return !lower.includes('revisions') && !lower.includes('location_layers');
}

export interface RevisionImage {
  id: string;
  path: string;
  version: string;
}

export interface RevisionSlot {
  original: RevisionImage;
  folder: string;
  folderId: string;
  revisions: RevisionImage[];
  panel?: { comic: string; number: number };
}

// Resolve real directory entries without following redirects, including for writes
// to a revision directory that does not exist yet.
function directory(path: string): boolean {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return false;
  if (!info.isDirectory()) throw new PanelError('The image folder is unavailable or redirected.', 409);
  return true;
}

function imageEntry(path: string, id: string, missing: string): RevisionImage {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile()) throw new PanelError(missing, 404);
  let version: string | undefined;
  return {
    id, path,
    get version() { return version ??= createHash('sha256').update(readFileSync(path)).digest('hex'); },
  };
}

export function revisionSlot(root: string, id: string, source: RevisionSource): RevisionSlot {
  const parts = id.split('/');
  const missing = source === 'panel' ? 'Panel image not found.' : 'Reference image not found.';
  if (!IMAGE.test(id) || parts.some(part => !part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part) || /[ .]$/.test(part))) {
    throw new PanelError(missing, 404);
  }
  const filename = parts.pop()!;
  let panel: RevisionSlot['panel'];
  if (source === 'panel') {
    const index = Number(filename.split('_')[0]);
    if (parts.length !== 1 || !Number.isSafeInteger(index + 1) || index < 0 || filename !== characterFileName(index)) {
      throw new PanelError(missing, 404);
    }
    panel = { comic: parts[0], number: index + 1 };
  } else if (!editableReference(id)) {
    throw new PanelError(missing, 404);
  }
  let parent = root;
  const base = panel ? [COMIC_SRC_DIR] : REFERENCE_ROOT.split('/');
  for (const part of [...base, ...parts]) {
    parent = join(parent, part);
    if (!directory(parent)) throw new PanelError(missing, 404);
  }
  const original = imageEntry(join(parent, filename), id, missing);
  const ext = extname(filename);
  const stem = basename(filename, ext);
  // Distinguish different formats of the same basename when both exist.
  const paired = ext.toLowerCase() !== '.png' && readdirSync(parent, { withFileTypes: true }).some(entry =>
    entry.isFile() && entry.name !== filename && IMAGE.test(entry.name)
    && basename(entry.name, extname(entry.name)).toLowerCase() === stem.toLowerCase());
  const folderName = `${paired ? filename : stem}_revisions`;
  const folder = join(parent, folderName);
  const folderId = posix.join(...parts, folderName);
  const revisions = directory(folder) ? readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && NUMBERED_PNG.test(entry.name))
    .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))
    .map(entry => imageEntry(join(folder, entry.name), posix.join(folderId, entry.name), 'Revision not found.')) : [];
  return { original, folder, folderId, revisions, panel };
}

export function revisionImage(slot: RevisionSlot, selection: string): RevisionImage {
  if (selection === ORIGINAL) return slot.original;
  const image = slot.revisions.find(entry => posix.basename(entry.id) === selection);
  if (!image) throw new PanelError('Revision not found.', 404);
  return image;
}

export function assertImageVersion(image: RevisionImage, version: string): void {
  if (image.version !== version) throw new PanelError('The image changed. Reopen it and try again.', 409);
}

function publish(path: string, bytes: Buffer, replace: boolean): void {
  const temporary = join(dirname(path), `.revision-${randomUUID()}.tmp`);
  const file = openSync(temporary, 'wx');
  try {
    try { writeFileSync(file, bytes); } finally { closeSync(file); }
    if (replace) renameSync(temporary, path);
    else linkSync(temporary, path);
  } finally {
    try { rmSync(temporary, { force: true }); } catch { /* Preserve the publish result. */ }
  }
}

export function saveNumberedRevision(slot: RevisionSlot, bytes: Buffer): string {
  const highest = slot.revisions.reduce((max, image) => {
    const number = BigInt(NUMBERED_PNG.exec(posix.basename(image.id))![1]);
    return number > max ? number : max;
  }, 0n);
  const next = `${String(highest + 1n).padStart(3, '0')}.png`;
  if (!directory(slot.folder)) mkdirSync(slot.folder);
  publish(join(slot.folder, next), bytes, false);
  return next;
}

export function acceptNumberedRevision(slot: RevisionSlot, replacement: Buffer, backup: Buffer, beforeReplace?: () => void): void {
  const path = join(slot.folder, BACKUP);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) publish(path, backup, false);
  else if (!info.isFile()) throw new PanelError('The original image backup is unavailable.', 409);
  beforeReplace?.();
  publish(slot.original.path, replacement, true);
}

export function deleteNumberedRevision(image: RevisionImage): void {
  unlinkSync(image.path);
}

export function imageRevisionScratch(root: string): string {
  const scratch = join(root, 'tmp');
  if (!directory(scratch)) mkdirSync(scratch);
  return scratch;
}
