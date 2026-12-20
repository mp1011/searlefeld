import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels } from './panels';
import { readStatus, writeStatus, type Status } from './status';
import { backgroundFileName } from './stages/background';
import { COMIC_FILE, FULL_BACKGROUND_FILE, FULL_BACKGROUND_LAYOUT_FILE, type FullBackgroundLayout } from './stages/stitch';
import { detailArtworkName } from './detailStrip';
import { acceptedAdjustment, originalBackgroundDigest } from './adjustedBackground';
export { originalBackgroundDigest } from './adjustedBackground';
export { ALL_CHARACTERS_ARTIFACT, FULL_DETAIL_ARTIFACT } from './detailStrip';

/** Stage IDs are persisted. Display order is separate so older workspaces keep their position. */
export const BACKGROUND_ADJUST_STAGE = 7;
export const NAV_STAGES = ['Panel Review', 'Background Generation', 'Full Background', 'Place Characters', 'Panel Detail', 'Speech', 'Background Adjust'] as const;
export const NAV_STAGE_ORDER: readonly number[] = [1, 2, BACKGROUND_ADJUST_STAGE, 3, 4, 5, 6];
export const LAST_NAV_STAGE = 6;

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

function legacyBackgroundAccepted(dir: string, status: Status): boolean {
  return stageComplete(dir, 3) || stageComplete(dir, 6) || !!detailArtworkName(dir) || status.stage > 5;
}

export function backgroundAccepted(dir: string, status: Status, index: number, digest?: string): boolean {
  if (!status.backgroundAdjust) return legacyBackgroundAccepted(dir, status) && !!(digest ?? originalBackgroundDigest(dir, index));
  const accepted = status.backgroundAdjust[index];
  return !!accepted && accepted === (digest ?? originalBackgroundDigest(dir, index))
    && (!status.backgroundAdjustment?.accepted[index] || !!acceptedAdjustment(dir, status, index, accepted));
}

export function pendingBackgrounds(dir: string, status: Status, count: number): number[] {
  return Array.from({ length: count }, (_, i) => i).filter(i => !backgroundAccepted(dir, status, i)).map(i => i + 1);
}

export function fullBackgroundBlocked(dir: string): boolean {
  const status = readStatus(dir);
  if (!status.backgroundAdjust && legacyBackgroundAccepted(dir, status)) return false;
  const stage = currentStage(dir);
  return (stage === BACKGROUND_ADJUST_STAGE || stage <= 2 || !!status.backgroundAdjust)
    && !stageComplete(dir, BACKGROUND_ADJUST_STAGE);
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
    case BACKGROUND_ADJUST_STAGE: {
      const count = panelCount(dir);
      return count > 0 && pendingBackgrounds(dir, readStatus(dir), count).length === 0;
    }
    default: return false;
  }
}

/** The comic's current stage: the saved one, else (older workspaces) the first stage still missing its artifact. */
export function currentStage(dir: string): number {
  const status = readStatus(dir);
  const saved = status.navigation?.stage;
  if (saved !== undefined) return NAV_STAGE_ORDER.includes(saved) ? saved : Math.min(LAST_NAV_STAGE, Math.max(1, saved));
  let stage = 1;
  while (stage < LAST_NAV_STAGE && stageComplete(dir, stage)) stage++;
  if (stage === 3 && !legacyBackgroundAccepted(dir, status)) {
    const approved = Array.from({ length: panelCount(dir) }, (_, i) => i).every(i => status.accepted?.['4']?.includes(i));
    return approved ? BACKGROUND_ADJUST_STAGE : 2;
  }
  return stage;
}

export function navigationEpoch(dir: string): number {
  try { return readStatus(dir).navigation?.epoch ?? 0; } catch { return 0; }
}

function fullBackgroundMatchesAcceptance(dir: string): boolean {
  const status = readStatus(dir);
  if (!status.backgroundAdjust) return true;
  const digests = Array.from({ length: panelCount(dir) }, (_, i) =>
    status.backgroundAdjustment?.accepted[i] ?? status.backgroundAdjust?.[i]);
  let stitched: FullBackgroundLayout['backgroundDigests'];
  try {
    stitched = (JSON.parse(readFileSync(join(dir, FULL_BACKGROUND_LAYOUT_FILE), 'utf8')) as FullBackgroundLayout).backgroundDigests;
  } catch { /* Older stitches can predate the layout file. */ }
  if (!stitched) return !Object.keys(status.backgroundAdjustment?.accepted ?? {}).length;
  return stitched.length === digests.length && digests.every((digest, i) => digest === stitched[i]);
}

export interface Advance { ok: boolean; reason?: string }
export function canAdvance(dir: string): Advance {
  const stage = currentStage(dir);
  if (stage === LAST_NAV_STAGE) return { ok: false, reason: 'Speech is the last stage.' };
  if (stage === 3 && fullBackgroundBlocked(dir)) return { ok: false, reason: 'Return to Background Adjust and accept every background.' };
  if (stage === 3 && stageComplete(dir, 3) && !fullBackgroundMatchesAcceptance(dir)) {
    return { ok: false, reason: 'Rebuild Full Background with the accepted panel backgrounds.' };
  }
  if (stage === BACKGROUND_ADJUST_STAGE) {
    const count = panelCount(dir);
    if (count <= 0) return { ok: false, reason: 'Background Adjust requires at least one panel.' };
    const pending = pendingBackgrounds(dir, readStatus(dir), count);
    if (pending.length) return { ok: false, reason: `Accept the background for ${pending.length === 1 ? 'panel' : 'panels'} ${pending.join(', ')}.` };
  } else if (stage === 4) {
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
  const next = NAV_STAGE_ORDER[NAV_STAGE_ORDER.indexOf(currentStage(dir)) + 1];
  save(dir, next, navigationEpoch(dir));
  return next;
}

/** Returns to an earlier stage, preserving saved work and invalidating older jobs. */
export function returnToStage(dir: string, target: number): number {
  const current = currentStage(dir);
  const targetIndex = NAV_STAGE_ORDER.indexOf(target);
  if (targetIndex < 0) throw new Error(`Unknown stage ${target}.`);
  if (targetIndex > NAV_STAGE_ORDER.indexOf(current)) throw new Error('Advance one stage at a time; a later stage cannot be selected directly.');
  if (target === current) return current;
  save(dir, target, navigationEpoch(dir) + 1);
  return target;
}
