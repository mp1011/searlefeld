import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';

/** Writes via a temp file + rename so an interrupted run never leaves half-written JSON. */
export function writeFileAtomic(path: string, content: string | Buffer): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, path);
}

/** SHA-256 of a file's bytes, used to bind records to the exact image they describe. */
export const fileDigest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Pixel size of a PNG, read from its header (the editor routes are synchronous, so sharp can't be used there). */
export function pngSize(path: string): { width: number; height: number } {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(24);
    readSync(fd, head, 0, 24, 0);
    return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
  } finally { closeSync(fd); }
}
