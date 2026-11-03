import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** Writes via a temp file + rename so an interrupted run never leaves half-written JSON. */
export function writeFileAtomic(path: string, content: string | Buffer): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, path);
}

/** SHA-256 of a file's bytes, used to bind records to the exact image they describe. */
export const fileDigest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
