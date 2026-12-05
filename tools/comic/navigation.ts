import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels } from './panels';
import { readStatus, writeStatus, type Status } from './status';
import { backgroundFileName } from './stages/background';
import { COMIC_FILE, FULL_BACKGROUND_FILE } from './stages/stitch';
import { detailArtworkName } from './detailStrip';
export { ALL_CHARACTERS_ARTIFACT, FULL_DETAIL_ARTIFACT } from './detailStrip';

/** The six comic-wide stages. Stage numbers are 1-based. */
export const NAV_STAGES = ['Panel Review', 'Background Generation', 'Full Background', 'Place Characters', 'Panel Detail', 'Speech'] as const;
export const LAST_NAV_STAGE = NAV_STAGES.length;

export const FULL_BACKGROUND_ARTIFACT = 'full_background.png';
export const MEASUREMENTS_ARTIFACT = 'character_measurements.png';
export const FULL_COMIC_ARTIFACT = 'full_comic.png';
export const placementFileName = (index: number): string => `${String(index).padStart(2, '0')}_character_placement.png`;

/** Pseudo input recorded by `inputDigests` so a job started before a return cannot publish afterwards. */
export const EPOCH_INPUT = 'status.json#epoch';

const exists = (dir: string, name: string) => existsSync(join(dir, name));

function panelCount(dir: string): number {
  try { return loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels.length; } catch { return -1; }
}

function pendingPlacements(dir: string, count: number): number[] {
  return Array.from({ length: count }, (_, i) => i)
    .filter(i => !exists(dir, placementFileName(i)))
    .map(i => i + 1);
}

/** Whether the artifact that completes `stage` exists. */
export function stageComplete(dir: string, stage: number): boolean {
  switch (stage) {
    case 1: return panelCount(dir) > 0;
    case 2: { const n = panelCount(dir); return n > 0 && Array.from({ length: n }, (_, i) => i).every(i => exists(dir, backgroundFileName(i))); }
    case 3: return exists(dir, FULL_BACKGROUND_ARTIFACT) || exists(dir, FULL_BACKGROUND_FILE);
    case 4: { const n = panelCount(dir); return n > 0 && pendingPlacements(dir, n).length === 0; }
    case 5: return detailArtworkName(dir) !== undefined;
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
  if (stage === 4) {
    const count = panelCount(dir);
    if (count <= 0) return { ok: false, reason: 'Place Characters requires at least one panel.' };
    const pending = pendingPlacements(dir, count);
    if (pending.length === 1) return { ok: false, reason: `Commit positions for panel ${pending[0]}.` };
    if (pending.length > 1) return { ok: false, reason: `Commit positions for panels ${pending.join(', ')}.` };
  } else if (!stageComplete(dir, stage)) {
    return { ok: false, reason: `${NAV_STAGES[stage - 1]} is not finished: its artifact has not been produced.` };
  }
  if (stage === 2) {
    const approved = readStatus(dir).accepted?.['4'] ?? [];
    const pending = Array.from({ length: panelCount(dir) }, (_, i) => i).filter(i => !approved.includes(i)).map(i => i + 1);
    if (pending.length === 1) return { ok: false, reason: `Approve the background for panel ${pending[0]}.` };
    if (pending.length > 1) return { ok: false, reason: `Approve the backgrounds for panels ${pending.join(', ')}.` };
  }
  return { ok: true };
}

function save(dir: string, stage: number, epoch: number): void {
  const status: Status = readStatus(dir);
  writeStatus(dir, { ...status, navigation: { stage, epoch } });
}

/** Pins an inferred stage before an editor action produces its completion artifact. */
export function rememberCurrentStage(dir: string): void {
  if (!readStatus(dir).navigation) save(dir, currentStage(dir), 0);
}

/** Moves to the next stage if the current stage has its artifact; throws otherwise. */
export function advanceStage(dir: string): number {
  const check = canAdvance(dir);
  if (!check.ok) throw new Error(check.reason);
  const next = currentStage(dir) + 1;
  save(dir, next, navigationEpoch(dir));
  return next;
}

/** Returns to an earlier stage, preserving saved work and invalidating older jobs. */
export function returnToStage(dir: string, target: number): number {
  const current = currentStage(dir);
  if (!Number.isInteger(target) || target < 1 || target > LAST_NAV_STAGE) throw new Error(`Unknown stage ${target}.`);
  if (target > current) throw new Error('Advance one stage at a time; a later stage cannot be selected directly.');
  if (target === current) return current;
  save(dir, target, navigationEpoch(dir) + 1);
  return target;
}
