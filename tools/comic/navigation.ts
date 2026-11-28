import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels } from './panels';
import { readStatus, writeStatus, type Status } from './status';
import { backgroundFileName } from './stages/background';
import { measureJsonName } from './measureStore';
import { characterFileName, characterLayerFileName, foregroundMaskFileName } from './stages/character';
import { speechFileName, speechLayerFileName } from './stages/speech';
import { COMIC_FILE, FULL_BACKGROUND_FILE, colorFileName } from './stages/stitch';

/** The six comic-wide stages. Stage numbers are 1-based. */
export const NAV_STAGES = ['Panel Review', 'Background Generation', 'Full Background', 'Character Measurement', 'Panel Detail', 'Speech'] as const;
export const LAST_NAV_STAGE = NAV_STAGES.length;

export const FULL_BACKGROUND_ARTIFACT = 'full_background.png';
export const MEASUREMENTS_ARTIFACT = 'character_measurements.png';
export const ALL_CHARACTERS_ARTIFACT = 'all_characters.png';
export const FULL_COMIC_ARTIFACT = 'full_comic.png';

/** Pseudo input recorded by `inputDigests` so a job started before a rollback cannot publish afterwards. */
export const EPOCH_INPUT = 'status.json#epoch';

const exists = (dir: string, name: string) => existsSync(join(dir, name));

function panelCount(dir: string): number {
  try { return loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels.length; } catch { return -1; }
}

/** Whether the artifact that completes `stage` exists. */
export function stageComplete(dir: string, stage: number): boolean {
  switch (stage) {
    case 1: return panelCount(dir) > 0;
    case 2: { const n = panelCount(dir); return n > 0 && Array.from({ length: n }, (_, i) => i).every(i => exists(dir, backgroundFileName(i))); }
    case 3: return exists(dir, FULL_BACKGROUND_ARTIFACT) || exists(dir, FULL_BACKGROUND_FILE);
    case 4: return exists(dir, MEASUREMENTS_ARTIFACT);
    // The first successful Panel Detail edit produces all_characters.png, which unlocks Speech.
    case 5: return exists(dir, ALL_CHARACTERS_ARTIFACT);
    case 6: return exists(dir, FULL_COMIC_ARTIFACT) || exists(dir, COMIC_FILE);
    default: return false;
  }
}

const clampStage = (n: number) => Math.min(LAST_NAV_STAGE, Math.max(1, n));

/** The comic's current stage: the saved one, else (older workspaces) the first stage still missing its artifact. */
export function currentStage(dir: string): number {
  const saved = readStatus(dir).navigation?.stage;
  if (saved !== undefined) return clampStage(saved);
  let stage = 1;
  while (stage < LAST_NAV_STAGE && stageComplete(dir, stage)) stage++;
  return stage;
}

export function navigationEpoch(dir: string): number {
  try { return readStatus(dir).navigation?.epoch ?? 0; } catch { return 0; }
}

export interface Advance { ok: boolean; reason?: string }
export function canAdvance(dir: string): Advance {
  const stage = currentStage(dir);
  if (stage >= LAST_NAV_STAGE) return { ok: false, reason: 'Speech is the last stage.' };
  if (!stageComplete(dir, stage)) return { ok: false, reason: `${NAV_STAGES[stage - 1]} is not finished: its artifact has not been produced.` };
  return { ok: true };
}

function save(dir: string, stage: number, epoch: number): void {
  const status: Status = readStatus(dir);
  writeStatus(dir, { ...status, navigation: { stage, epoch } });
}

/** Moves to the next stage if the current stage has its artifact; throws otherwise. */
export function advanceStage(dir: string): number {
  const check = canAdvance(dir);
  if (!check.ok) throw new Error(check.reason);
  const next = currentStage(dir) + 1;
  save(dir, next, navigationEpoch(dir));
  return next;
}

/** Per-panel files that are outputs (`outputs`) or editable-input state (`state`) of each stage. */
// Built lazily: staged.ts imports this module, so the stage modules may not be initialised yet at load.
const stageFiles = (): Record<number, { outputs: Array<(i: number) => string>; state: Array<(i: number) => string> }> => ({
  2: { outputs: [backgroundFileName], state: [] },
  4: { outputs: [], state: [measureJsonName] },
  5: { outputs: [characterLayerFileName, characterFileName, foregroundMaskFileName], state: [] },
  6: { outputs: [speechLayerFileName, speechFileName, colorFileName], state: [] },
});
const stageArtifacts = (): Record<number, string[]> => ({
  3: [FULL_BACKGROUND_ARTIFACT, FULL_BACKGROUND_FILE],
  4: [MEASUREMENTS_ARTIFACT],
  5: [ALL_CHARACTERS_ARTIFACT],
  6: [FULL_COMIC_ARTIFACT, COMIC_FILE],
});
/** Legacy per-panel stage whose approvals belong to a navigation stage. */
const LEGACY_STAGE: Record<number, number> = { 2: 4, 4: 5, 5: 5, 6: 6 };

/**
 * Returns to an earlier stage. Its artifact and editable inputs are kept; every later
 * stage's outputs and editing state are discarded, and in-flight jobs are invalidated.
 */
export function returnToStage(dir: string, target: number): number {
  const current = currentStage(dir);
  if (!Number.isInteger(target) || target < 1 || target > LAST_NAV_STAGE) throw new Error(`Unknown stage ${target}.`);
  if (target > current) throw new Error('Advance one stage at a time; a later stage cannot be selected directly.');
  if (target === current) return current;
  const count = Math.max(0, panelCount(dir));
  const allFiles = stageFiles(); const allArtifacts = stageArtifacts();
  for (let stage = target + 1; stage <= LAST_NAV_STAGE; stage++) {
    for (const name of allArtifacts[stage] ?? []) rmSync(join(dir, name), { force: true });
    const files = allFiles[stage];
    for (let i = 0; i < count; i++) for (const make of [...(files?.outputs ?? []), ...(files?.state ?? [])]) rmSync(join(dir, make(i)), { force: true });
  }
  // Held candidates may belong to discarded stages; they must not be published later.
  rmSync(join(dir, '.candidates'), { recursive: true, force: true });
  const status = readStatus(dir);
  const accepted = { ...status.accepted };
  for (let stage = target + 1; stage <= LAST_NAV_STAGE; stage++) if (LEGACY_STAGE[stage] && !(LEGACY_STAGE[target] === LEGACY_STAGE[stage])) delete accepted[String(LEGACY_STAGE[stage])];
  const next: Status = { ...status, accepted, navigation: { stage: target, epoch: navigationEpoch(dir) + 1 } };
  if (Object.keys(accepted).length === 0) delete next.accepted;
  writeStatus(dir, next);
  return target;
}
