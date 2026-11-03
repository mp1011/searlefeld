import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validScene } from './uiCharacter';
import { loadPanels } from './panels';
import type { Status } from './status';

/** A browser character scene is valid when its panel is accepted at stage 5 and its provenance digest matches the image. */
export async function validCharacter(dir: string, i: number): Promise<boolean> {
  try {
    const status = JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8'));
    return !!status.accepted?.['5']?.includes(i) && validScene(dir, i);
  } catch { return false; }
}

/** Throws a readable error unless every panel has an accepted, provenance-matched character scene. */
export async function validateCharacterPrerequisites(dir: string, status: Status): Promise<Status> {
  const { panels } = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  for (const i of panels.keys()) {
    if (!await validCharacter(dir, i)) throw new Error(`Generate and approve the character scene for panel ${i + 1} first.`);
  }
  return status;
}
