import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { characterDescription } from '../stages/character_references';
import { panelRequestFields, renderImagePrompt } from './panelRequest';
import { PREVIEW_COMIC_FILE, previewSketchFileName, stitchComic } from '../stages/stitch';
import { imageSize } from '../stages/background_reference';
import type { StagedTemp } from '../staged';
import { characterFileName } from '../stages/character';
import { speechFileName } from '../stages/speech';
import { confined } from './app';
import { contextDigests } from './promptReview';
import type { OnepassPlan } from './characterOnepass';
import type { Job } from './jobs';

/** `sketch`: one stage/all-scope preview sketch held as a candidate; `preview`: one panel of a full-comic preview (each panel is its own review). */
export type SketchFlow = 'sketch' | 'preview';
export const isSketchFlow = (flow?: string): flow is SketchFlow => flow === 'sketch' || flow === 'preview';

export const previewTempDir = (dir: string): string => join(dir, '.candidates', 'preview-sketch');
export const clearPreviewTemp = (dir: string): void => rmSync(previewTempDir(dir), { recursive: true, force: true });

/** Prepares one sketch request (never generates). The preview flow sketches panel `job.previewStep` with the all-stages prompt. */
export function prepareSketchPlan(root: string, job: Job): OnepassPlan {
  const dir = join(root, COMIC_SRC_DIR, job.comic);
  const index = job.kind === 'stitch' ? job.previewStep ?? 0 : job.panel! - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[index];
  if (!panel) throw new Error('Panel no longer exists');
  mkdirSync(join(dir, '.candidates'), { recursive: true });
  const destination = join(dir, '.candidates', `${randomUUID()}_sketch.png`);
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const inputs: OnepassPlan['inputs'] = [];
  const sheet = (file: string) => { // Sketch prompts only name the sheet; sheets that exist are also reviewable image inputs.
    const path = resolve(references, file);
    if (confined(references, file) && !inputs.some(x => x.path === path)) inputs.push({ path, role: 'character identity reference' });
    return path;
  };
  // Sheets that exist become reviewable image inputs; the template itself only says to match the attached sheet.
  const cast = panel.characters.filter(c => c.character.trim());
  for (const c of cast) characterDescription(c, sheet);
  const scope = job.kind !== 'stitch' && job.scope !== 'all' && job.stage === 5 ? 'character' as const : 'all' as const;
  const base = panelRequestFields(dir, index + 1, job.kind === 'stitch' ? 'preview' : 'sketch', 'sketch', '');
  const request = { ...base, scope, comicRules: '', backgroundReference: panel.background.reference?.trim() || undefined, characters: base.characters.map((c, k) => ({ ...c, dialogue: cast[k].dialogue })) };
  const prompt = renderImagePrompt(request);
  const watched = ['panels.json', 'status.json'];
  return { prompt, destination, temporaryInputs: [], inputs, context: contextDigests(dir, watched), request, available: [] };
}

/** Validates a reviewed single sketch and returns it as the held (unpublished) stage image. */
export async function finishSketch(dir: string, job: Job, destination: string): Promise<StagedTemp> {
  if (!existsSync(destination)) throw new Error('The reviewed generation did not write the sketch.');
  await imageSize(destination);
  const name = job.stage === 5 ? characterFileName(job.panel! - 1) : speechFileName(job.panel! - 1); // A sketch is saved as the stage's panel image.
  return { files: [{ name, temp: destination }], inputs: [] };
}

/** Validates a reviewed preview panel and keeps it in the job's temporary folder until every panel is reviewed. */
export async function finishPreviewPanel(dir: string, index: number, destination: string, assertCurrent: () => void): Promise<void> {
  if (!existsSync(destination)) throw new Error(`The reviewed generation did not write the sketch for panel ${index + 1}.`);
  await imageSize(destination);
  assertCurrent();
  mkdirSync(previewTempDir(dir), { recursive: true });
  renameSync(destination, join(previewTempDir(dir), previewSketchFileName(index)));
}

/** Stitches from the temporary sketches first, then publishes; any failure leaves the published preview files as they were. */
export async function publishPreview(dir: string): Promise<void> {
  const count = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels.length;
  const temp = (i: number) => join(previewTempDir(dir), previewSketchFileName(i));
  await stitchComic(dir, { names: i => join('.candidates', 'preview-sketch', previewSketchFileName(i)), output: PREVIEW_COMIC_FILE });
  for (let i = 0; i < count; i++) renameSync(temp(i), join(dir, previewSketchFileName(i)));
  clearPreviewTemp(dir);
}
