import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadPanels } from '../panels';
import { readBackgroundRecord, renderRecord } from '../editor/backgroundCrop';
import { BACKGROUND_STAGE, backgroundFileName, panelPixelSize } from './background';
import { reviewPanels, type PanelResult } from './review';
import type { StageHandler } from './index';

/**
 * CLI Background stage: no agent. Each panel's image is rendered from its saved `NN_background.json`
 * (made with the editor's manual crop and blur); panels without a record must be cropped in the editor first.
 */
export const backgroundStage: StageHandler = async (ctx) => {
  const repoRoot = dirname(dirname(ctx.comicDir)); // comic_src/NNN_name -> repo root
  const loadCurrent = () => loadPanels(readFileSync(join(ctx.comicDir, 'panels.json'), 'utf8'));

  const generate = async (index: number): Promise<PanelResult> => {
    let panel;
    try { panel = loadCurrent().panels[index]; } catch (e) { return { ok: false, message: (e as Error).message }; }
    if (!panel) return { ok: false, message: `panels.json has no panel ${index}` };
    const record = readBackgroundRecord(ctx.comicDir, index);
    if (!record) return { ok: false, message: 'no saved crop; crop this panel in the comic editor (Background stage) first' };
    const destination = join(ctx.comicDir, backgroundFileName(index));
    const temp = `${destination}.tmp.png`;
    try {
      await renderRecord(repoRoot, record, panelPixelSize(panel), temp);
      renameSync(temp, destination);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    } finally { rmSync(temp, { force: true }); }
    return { ok: true, message: destination };
  };

  const done = await reviewPanels(ctx, BACKGROUND_STAGE, {
    label: 'Background image',
    panelCount: loadCurrent().panels.length,
    generate,
    tweak: async () => { ctx.log('Adjust the crop and blur in the comic editor, then re-generate.'); },
    exists: (index) => existsSync(join(ctx.comicDir, backgroundFileName(index))),
  });
  if (!done) return ctx.status;
  return {
    ...ctx.status,
    stage: BACKGROUND_STAGE + 1,
    completed: [...new Set([...ctx.status.completed, BACKGROUND_STAGE])],
  };
};
