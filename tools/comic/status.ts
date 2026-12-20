import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './fsutil';

export const LAST_STAGE = 7;

/** Shared labels live outside the handler registry so editor imports cannot initialize stages recursively. */
export const STAGE_NAMES: Record<number, string> = {
  1: 'Scaffolding',
  2: 'Panel Descriptions',
  3: 'Panel Review',
  4: 'Background Generation',
  5: 'Character Generation',
  6: 'Speech',
  7: 'Final touches',
};

export interface Status {
  /** The stage the comic is up to (1-7), or LAST_STAGE + 1 when finished. */
  stage: number;
  completed: number[];
  /** Per-panel progress for the review stages: stage number -> accepted 0-based panel indexes. */
  accepted?: Record<string, number[]>;
  /** Browser resume position, independent of approvals retained during a revisit. */
  editorSelection?: { stage: number; panel: number };
  /** Comic-wide stage ID (see navigation.ts) and the counter that invalidates in-flight jobs on a return. */
  navigation?: { stage: number; epoch: number };
  /** Original background digest at acceptance, keyed by zero-based panel index. */
  backgroundAdjust?: Record<string, string>;
  backgroundAdjustment?: {
    global: string;
    prompts: Record<string, string>;
    previews: Record<string, { original: string; image: string }>;
    accepted: Record<string, string>;
  };
}

export function statusPath(comicDir: string): string {
  return join(comicDir, 'status.json');
}

export function readStatus(comicDir: string): Status {
  const path = statusPath(comicDir);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`Cannot read ${path}: ${(e as Error).message}`);
  }
  const s = parsed as Partial<Status>;
  if (!Number.isInteger(s?.stage) || !Array.isArray(s?.completed)) {
    throw new Error(`${path} must contain an integer "stage" and a "completed" array.`);
  }
  const status: Status = { stage: s.stage as number, completed: s.completed as number[] };
  if (s.accepted) status.accepted = s.accepted;
  if (s.editorSelection && Number.isInteger(s.editorSelection.stage) && Number.isInteger(s.editorSelection.panel)) status.editorSelection = s.editorSelection;
  if (s.navigation && Number.isInteger(s.navigation.stage) && Number.isInteger(s.navigation.epoch)) status.navigation = s.navigation;
  if (s.backgroundAdjust && typeof s.backgroundAdjust === 'object' && !Array.isArray(s.backgroundAdjust)) status.backgroundAdjust = s.backgroundAdjust;
  if (s.backgroundAdjustment) status.backgroundAdjustment = s.backgroundAdjustment;
  return status;
}

export function writeStatus(comicDir: string, status: Status): void {
  writeFileAtomic(statusPath(comicDir), JSON.stringify(status, null, 2) + '\n');
}
