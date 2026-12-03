import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels, type Panel } from '../panels';
import sharp from 'sharp';
import { bubbleTexts, defaultBubbles, loadFont, reconcileBubbles, renderBubblesLayer, speakers } from './bubbles';
import { characterFileName } from './character';
import { overlay } from './layers';
import { reviewPanels, type PanelResult } from './review';
import type { StageContext, StageHandler } from './index';
import { validateCharacterPrerequisites } from '../characterValidity';
import { randomUUID } from 'node:crypto';
import { assertInputsUnchanged, inputDigests, type StagedTemp } from '../staged';
import { validScene } from '../uiCharacter';
import { fileDigest, writeFileAtomic } from '../fsutil';
import { FULL_COMIC_ARTIFACT } from '../navigation';
import { assertCanvas, detailInputFiles, detailArtworkName } from '../detailStrip';
import { renderFullComic } from './fullComic';
import { panelRect, readComicLayout } from './stitch';

export const SPEECH_STAGE = 6;

/** The composite: background + character + speech bubbles. */
export function speechFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_background_character_speech.png`;
}

/** The speech bubbles alone, on a transparent background. */
export function speechLayerFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_speech.png`;
}

/** The panel's spoken lines in order, as `Name: "text"`; characters with no dialogue are skipped. */
export function dialogueLines(panel: Panel): string[] {
  return panel.characters
    .filter((c) => c.character.trim() && c.dialogue.trim())
    .map((c) => `${c.character.trim()}: "${c.dialogue.trim()}"`);
}

/**
 * Makes the saved bubbles match the panel's current dialogue (adding default bubbles when there are none).
 * Returns false when panels.json already matched.
 */
export async function ensureBubbles(comicDir: string, index: number): Promise<boolean> {
  const file = join(comicDir, 'panels.json');
  const data = loadPanels(readFileSync(file, 'utf8'));
  const panel = data.panels[index];
  if (!panel) return false;
  const size = await imageSize(join(comicDir, characterFileName(index)));
  const bubbles = panel.bubbles?.length ? reconcileBubbles(panel, size, loadFont()) : speakers(panel).length ? defaultBubbles(panel, size, loadFont()) : [];
  if (JSON.stringify(bubbles) === JSON.stringify(panel.bubbles ?? [])) return false;
  if (bubbles.length) panel.bubbles = bubbles; else delete panel.bubbles;
  writeFileAtomic(file, JSON.stringify(data, null, 2) + '\n');
  return true;
}

async function imageSize(source: Buffer | string): Promise<{ width: number; height: number }> {
  const { width, height } = await sharp(source).metadata();
  return { width: width!, height: height! };
}

/** Draws the panel's saved bubbles into a transparent layer the size of the character image, and composites it. */
async function drawSpeech(panel: Panel, source: Buffer | string, layer: string, out: string): Promise<void> {
  const size = await imageSize(source);
  const all = panel.bubbles ?? [];
  const texts = bubbleTexts(panel, all);
  const bubbles = all.filter((_, i) => texts[i]);
  const balloonLayer = await renderBubblesLayer(panel, bubbles, size);
  writeFileSync(layer, balloonLayer);
  writeFileSync(out, await overlay(typeof source === 'string' ? readFileSync(source) : source, balloonLayer));
}

/** Browser operation: preserve published output and approvals until generation succeeds. */
export async function generatePanelSpeech(ctx: StageContext, index: number): Promise<void> {
  const staged = await stagePanelSpeech(ctx, index);
  try {
    assertInputsUnchanged(ctx.comicDir, staged.inputs);
    for (const f of staged.files) writeFileAtomic(join(ctx.comicDir, f.name), readFileSync(f.temp));
  } finally { for (const f of staged.files) rmSync(f.temp, { force: true }); }
}

/** Produce step: builds the speech layer and composite without publishing them. */
export async function stagePanelSpeech(ctx: StageContext, index: number): Promise<StagedTemp> {
  await validateCharacterPrerequisites(ctx.comicDir, ctx.status);
  const panelsPath = join(ctx.comicDir, 'panels.json');
  await ensureBubbles(ctx.comicDir, index);
  const text = readFileSync(panelsPath, 'utf8');
  const { panels } = loadPanels(text);
  const panel = panels[index];
  if (!panel || panel.style === 'sketch') throw new Error('UI speech generation requires a non-sketch panel.');
  const source = join(ctx.comicDir, characterFileName(index));
  const digest = fileDigest(source);
  const shared = detailArtworkName(ctx.comicDir);
  const inputs = inputDigests(ctx.comicDir, ['panels.json', characterFileName(index)], detailInputFiles());
  const layer = join(ctx.comicDir, `${randomUUID()}.speech.png`);
  const out = join(ctx.comicDir, `${randomUUID()}.speech-composite.png`);
  const strip = join(ctx.comicDir, `${randomUUID()}.full-comic.png`);
  try {
    let artwork: Buffer | string = source;
    if (shared) {
      const canvas = readFileSync(join(ctx.comicDir, shared));
      const layout = readComicLayout(ctx.comicDir, panels);
      await assertCanvas(canvas, layout);
      const { width, height } = await imageSize(source);
      const crop = await sharp(canvas).extract(panelRect(layout.panels[index])).png().toBuffer();
      artwork = await sharp(crop).resize(width, height, { fit: 'fill' }).png().toBuffer();
    }
    await drawSpeech(panel, artwork, layer, out);
    // Rebuild the lettered strip from the saved balloons and shared speech-free artwork.
    if (shared) writeFileSync(strip, await renderFullComic(ctx.comicDir));
    if (readFileSync(panelsPath, 'utf8') !== text || fileDigest(source) !== digest || !validScene(ctx.comicDir, index)) throw new Error('Speech inputs changed during generation. Retry.');
    return { files: [{ name: speechLayerFileName(index), temp: layer }, { name: speechFileName(index), temp: out }, ...(shared ? [{ name: FULL_COMIC_ARTIFACT, temp: strip }] : [])], inputs };
  } catch (error) { rmSync(layer, { force: true }); rmSync(out, { force: true }); rmSync(strip, { force: true }); throw error; }
}

export const speechStage: StageHandler = async (ctx: StageContext) => {
  const loadCurrent = () => loadPanels(readFileSync(join(ctx.comicDir, 'panels.json'), 'utf8'));

  const generate = async (index: number): Promise<PanelResult> => {
    let panel: Panel;
    try {
      if (existsSync(join(ctx.comicDir, characterFileName(index)))) await ensureBubbles(ctx.comicDir, index);
      panel = loadCurrent().panels[index];
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    if (!panel) return { ok: false, message: `panels.json has no panel ${index}` };
    const source = join(ctx.comicDir, characterFileName(index));
    if (!existsSync(source)) return { ok: false, message: `character image not found: ${source}` };
    const out = join(ctx.comicDir, speechFileName(index));
    const layer = join(ctx.comicDir, speechLayerFileName(index));
    rmSync(layer, { force: true });
    rmSync(out, { force: true });
    await drawSpeech(panel, source, layer, out);
    return { ok: true, message: out };
  };

  const done = await reviewPanels(ctx, SPEECH_STAGE, {
    label: 'Speech image',
    panelCount: loadCurrent().panels.length,
    generate,
    reviewNote: (index) => {
      const panel = loadCurrent().panels[index];
      const lines = panel ? dialogueLines(panel) : [];
      return lines.length ? `Expected dialogue for panel ${index}:\n${lines.join('\n')}` : undefined;
    },
    // Bubbles are drawn from code, so there is no AI layer to tweak; the speech tweak prompt was removed.
    tweakLabel: () => 'Tweak (unavailable: bubbles are drawn from code)',
    tweak: async () => { ctx.log('Speech bubbles are drawn from code, so there is nothing to tweak. Edit the bubbles in panels.json, then regenerate.'); },
    exists: (index) => existsSync(join(ctx.comicDir, speechFileName(index))),
  });
  if (!done) return ctx.status;
  return {
    ...ctx.status,
    stage: SPEECH_STAGE + 1,
    completed: [...new Set([...ctx.status.completed, SPEECH_STAGE])],
  };
};
