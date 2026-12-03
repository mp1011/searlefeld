import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileDigest } from './fsutil';
import { EPOCH_INPUT, navigationEpoch } from './navigation';

/** Output of a stage's produce step: validated files not yet published, plus the inputs they were made from. */
export interface Staged {
  /** Final file names (relative to the comic folder), stored under `dir` while held. */
  files: string[];
  /** Comic-folder files whose digest must be unchanged at publication. */
  inputs: { name: string; digest: string | null }[];
}
export interface StagedTemp { files: { name: string; temp: string }[]; inputs: Staged['inputs'] }

export const inputDigests = (comicDir: string, names: string[], optional: string[] = []): Staged['inputs'] =>
  [...names.map(name => ({ name, digest: fileDigest(join(comicDir, name)) })),
    ...optional.map(name => ({ name, digest: existsSync(join(comicDir, name)) ? fileDigest(join(comicDir, name)) : null })),
    { name: EPOCH_INPUT, digest: String(navigationEpoch(comicDir)) }];

/** Candidate folder for a held result. */
export const candidateDir = (comicDir: string, kind: string, panel: number): string => join(comicDir, '.candidates', `${kind}-${panel}`);

/** Moves temp outputs into the candidate folder under their final names. */
export function holdStaged(held: string, staged: StagedTemp): Staged {
  rmSync(held, { recursive: true, force: true }); mkdirSync(held, { recursive: true });
  for (const f of staged.files) renameSync(f.temp, join(held, f.name));
  return { files: staged.files.map(f => f.name), inputs: staged.inputs };
}

/** Throws unless every recorded input is unchanged. */
export function assertInputsUnchanged(comicDir: string, inputs: Staged['inputs']): void {
  for (const input of inputs) {
    if (input.name === EPOCH_INPUT) {
      if (input.digest !== String(navigationEpoch(comicDir))) throw new Error('The comic returned to an earlier stage since generation started. Generate again.');
      continue;
    }
    const path = join(comicDir, input.name);
    if ((existsSync(path) ? fileDigest(path) : null) !== input.digest) throw new Error(`${input.name} changed since generation. Reject this image and generate again.`);
  }
}

/** Publishes held files over the current artifacts (rename; validated by the caller beforehand). */
export function publishHeld(comicDir: string, held: string, staged: Staged): void {
  assertInputsUnchanged(comicDir, staged.inputs);
  for (const name of staged.files) if (!existsSync(join(held, name))) throw new Error(`Candidate file missing: ${name}`);
  for (const name of staged.files) {
    const target = join(comicDir, name);
    // Keep exactly one prior version (reference-only; never composited or stitched).
    if (existsSync(target)) renameSync(target, join(comicDir, previousFileName(name)));
    renameSync(join(held, name), target);
  }
}

/** `00_background.png` → `00_background_previous.png`. */
export const previousFileName = (name: string): string => name.replace(/\.png$/i, '_previous.png');
