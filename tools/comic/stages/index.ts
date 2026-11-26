import type { Codex } from '../codex';
import type { Ask } from '../menu';
import type { Status } from '../status';
import { STAGE_NAMES } from '../status';
export { STAGE_NAMES } from '../status';
import { backgroundStage } from './backgroundStage';
import { characterStage } from './character';
import { panelReviewStage } from './panel_review';
import { panelDescriptionsStage } from './panels';
import { speechStage } from './speech';
import { completedStage, stitchStage } from './stitch';

export interface StageContext {
  comicDir: string;
  status: Status;
  codex: Codex;
  ask: Ask;
  log: (message: string) => void;
}

/** Runs one stage's menu/work and returns the status to continue with. */
export type StageHandler = (ctx: StageContext) => Promise<Status>;

export const notImplemented = (stage: number): StageHandler => async (ctx) => {
  ctx.log(`Stage ${stage} (${STAGE_NAMES[stage]}) is not implemented yet.`);
  return ctx.status;
};

/** Later stage subtasks replace their entry here. */
export const stageHandlers: Record<number, StageHandler> = Object.fromEntries(
  [2, 3, 4, 5, 6, 7].map((n) => [n, notImplemented(n)]),
);
stageHandlers[2] = panelDescriptionsStage;
stageHandlers[3] = panelReviewStage;
stageHandlers[4] = backgroundStage;
stageHandlers[5] = characterStage;
stageHandlers[6] = speechStage;
stageHandlers[7] = stitchStage;
stageHandlers[8] = completedStage;
