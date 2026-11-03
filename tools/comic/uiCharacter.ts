import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileDigest } from './fsutil';

export const sceneRecord = (i: number) => `${String(i).padStart(2, '0')}_ui_character.json`;
/** UI provenance cannot grant source or mask approval in the CLI workflow. */
export function validScene(dir: string, i: number): boolean {
  try {
    const record = JSON.parse(readFileSync(join(dir, sceneRecord(i)), 'utf8'));
    return record.mode === 'ui-full-scene' && record.digest === fileDigest(join(dir, `${String(i).padStart(2, '0')}_background_and_character.png`));
  } catch { return false; }
}
