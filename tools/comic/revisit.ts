import type { Ask } from './menu';
import { chooseOption } from './menu';
import { LAST_STAGE, type Status } from './status';
import { STAGE_NAMES } from './status';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { backgroundFileName } from './stages/background';
import { measureJsonName } from './measureStore';
import { characterFileName, characterLayerFileName, foregroundMaskFileName } from './stages/character';
import { speechFileName, speechLayerFileName } from './stages/speech';
import { colorFileName } from './stages/stitch';

/** Stages whose acceptance is tracked per panel in status.accepted. */
export const PER_PANEL_STAGES = [4, 5, 6];
const FIRST_REVISITABLE = 2;

/** Files a per-panel stage produces for one panel, keyed by stage. */
const STAGE_FILES: Record<number, Array<(index: number) => string>> = {
  4: [backgroundFileName, measureJsonName],
  5: [characterLayerFileName, characterFileName, foregroundMaskFileName],
  6: [speechLayerFileName, speechFileName],
  7: [colorFileName],
};

/** Deletes the files of `stage` and every later stage (for one panel, or all panels) so none is left stale. */
export function clearStaleFiles(comicDir: string, stage: number, panelCount: number, panel?: number): void {
  const indexes = panel === undefined ? Array.from({ length: panelCount }, (_, i) => i) : [panel];
  for (const [s, makers] of Object.entries(STAGE_FILES)) {
    // Backgrounds are kept when revisiting stage 5 or later; revisiting stage 4 regenerates them.
    if (Number(s) < stage) continue;
    for (const i of indexes) for (const make of makers) rmSync(join(comicDir, make(i)), { force: true });
  }
}

/** Rewinds to a whole stage: it and every later stage must be done again. */
export function revisitStage(status: Status, stage: number): Status {
  const next: Status = { stage, completed: status.completed.filter((s) => s < stage) };
  if (status.accepted) {
    const accepted = Object.fromEntries(Object.entries(status.accepted).filter(([k]) => Number(k) < stage));
    if (Object.keys(accepted).length > 0) next.accepted = accepted;
  }
  return next;
}

/** Rewinds to one panel of a per-panel stage: only that panel is redone, here and in later per-panel stages. */
export function revisitPanel(status: Status, stage: number, panel: number): Status {
  const accepted: Record<string, number[]> = { ...status.accepted };
  for (const s of PER_PANEL_STAGES.filter((n) => n >= stage)) {
    const key = String(s);
    if (accepted[key]) accepted[key] = accepted[key].filter((p) => p !== panel);
  }
  return { stage, completed: status.completed.filter((s) => s < stage), accepted };
}

/**
 * Offers to go back to an approved stage or panel. Anything but "r" (including empty input)
 * continues unchanged. Returns the status to continue with.
 */
export async function offerRevisit(status: Status, ask: Ask, comicDir?: string, panelCount = 0): Promise<Status> {
  const last = Math.min(status.stage, LAST_STAGE + 1) - 1;
  const stages: number[] = [];
  for (let s = FIRST_REVISITABLE; s <= last; s++) stages.push(s);
  const acceptedIn = (s: number) => (PER_PANEL_STAGES.includes(s) ? (status.accepted?.[String(s)] ?? []) : []);
  // The stage in progress can still have approved panels worth redoing.
  const inProgress = status.stage <= LAST_STAGE && acceptedIn(status.stage).length > 0;
  if (inProgress) stages.push(status.stage);
  if (stages.length === 0) return status;
  if (!/^r/i.test((await ask('Press Enter to continue, or r to revisit an earlier stage or panel. ')).trim())) return status;

  const stage = stages[await chooseOption(ask, 'Which stage do you want to revisit?', stages.map((s) => `Stage ${s}: ${STAGE_NAMES[s]}`))];
  const panels = acceptedIn(stage);
  const wipe = (panel?: number) => { if (comicDir) clearStaleFiles(comicDir, stage, panelCount, panel); };
  if (panels.length === 0) { wipe(); return revisitStage(status, stage); }

  // Redoing the whole of the stage in progress is not a revisit, so only its panels are offered.
  const current = stage === status.stage;
  const options = [...(current ? [] : ['The whole stage']), ...panels.map((p) => `Panel ${p}`)];
  const choice = await chooseOption(ask, 'Revisit what?', options);
  if (current) { wipe(panels[choice]); return revisitPanel(status, stage, panels[choice]); }
  if (choice === 0) { wipe(); return revisitStage(status, stage); }
  wipe(panels[choice - 1]);
  return revisitPanel(status, stage, panels[choice - 1]);
}
