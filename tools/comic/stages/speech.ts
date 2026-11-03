import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels, type Panel } from '../panels';
import { panelPixelSize, tweakPrompt } from './background';
import { characterFileName } from './character';
import { KEY_COLOR_HEX, composite, keyAndComposite, transparentLike } from './layers';
import { reviewPanels, type PanelResult } from './review';
import type { StageContext, StageHandler } from './index';
import { validateCharacterPrerequisites } from '../characterValidity';
import { randomUUID } from 'node:crypto';
import { inputDigests, type StagedTemp } from '../staged';
import { validScene } from '../uiCharacter';
import { fileDigest, writeFileAtomic } from '../fsutil';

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

/** Codex prompt drawing only the panel's speech bubbles on a flat key colour, guided by the composite. */
export function speechPrompt(panel: Panel, guide: string, destination: string): string {
  const { width, height } = panelPixelSize(panel);
  return [
    `Look at the comic panel image ${guide}. Draw only speech bubbles for it, as a ${width}x${height} pixel image (the same size as that panel), with each bubble positioned over the panel so that it points at the character who speaks it.`,
    `Draw nothing else: fill everything that is not a speech bubble with one flat, uniform ${KEY_COLOR_HEX} (pure magenta) colour, with no gradients, shadows or texture on it. Do not use that colour in the bubbles or text. Do not redraw the characters or the background.`,
    'The lines, in reading order, are:',
    ...dialogueLines(panel).map((l) => `- ${l}`),
    'Spell the text of every line exactly as given, with no changes, additions or omissions.',
    `Store the result as a PNG in ${destination}.`,
  ].join('\n');
}

/** Codex prompt for tweaking the speech layer, which is keyed back to transparency afterwards. */
export function speechTweakPrompt(layerPath: string): string {
  return `${tweakPrompt(layerPath)} The image contains only speech bubbles on a flat ${KEY_COLOR_HEX} (pure magenta) background; keep it that way, and keep that colour out of the bubbles and text.`;
}

/** Browser operation: preserve published output and approvals until generation succeeds. */
export async function generatePanelSpeech(ctx: StageContext, index: number): Promise<void> {
  const staged = await stagePanelSpeech(ctx, index);
  try {
    for (const f of staged.files) writeFileAtomic(join(ctx.comicDir, f.name), readFileSync(f.temp));
  } finally { for (const f of staged.files) rmSync(f.temp, { force: true }); }
}

/** Produce step: builds the speech layer and composite without publishing them. */
export async function stagePanelSpeech(ctx: StageContext, index: number): Promise<StagedTemp> {
  await validateCharacterPrerequisites(ctx.comicDir, ctx.status);
  const panelsPath = join(ctx.comicDir, 'panels.json');
  const text = readFileSync(panelsPath, 'utf8');
  const panel = loadPanels(text).panels[index];
  if (!panel || panel.style === 'sketch') throw new Error('UI speech generation requires a non-sketch panel.');
  const source = join(ctx.comicDir, characterFileName(index));
  const digest = fileDigest(source);
  const inputs = inputDigests(ctx.comicDir, ['panels.json', characterFileName(index)]);
  const layer = join(ctx.comicDir, `${randomUUID()}.speech.png`);
  const out = join(ctx.comicDir, `${randomUUID()}.speech-composite.png`);
  try {
    if (dialogueLines(panel).length) {
      const result = await ctx.codex.runNonInteractive(ctx.comicDir, speechPrompt(panel, source, layer));
      if (result.exitCode !== 0) throw new Error(`Speech generation failed (exit ${result.exitCode}): ${result.output}`);
      if (!existsSync(layer)) throw new Error('Speech generation did not write a speech layer.');
      await keyAndComposite(layer, source, out);
    } else {
      writeFileSync(layer, await transparentLike(readFileSync(source)));
      await composite(layer, source, out);
    }
    if (readFileSync(panelsPath, 'utf8') !== text || fileDigest(source) !== digest || !validScene(ctx.comicDir, index)) throw new Error('Speech inputs changed during generation. Retry.');
    return { files: [{ name: speechLayerFileName(index), temp: layer }, { name: speechFileName(index), temp: out }], inputs };
  } catch (error) { rmSync(layer, { force: true }); rmSync(out, { force: true }); throw error; }
}

export const speechStage: StageHandler = async (ctx: StageContext) => {
  const loadCurrent = () => loadPanels(readFileSync(join(ctx.comicDir, 'panels.json'), 'utf8'));

  const generate = async (index: number): Promise<PanelResult> => {
    let panel: Panel;
    try {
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
    if (dialogueLines(panel).length === 0) {
      writeFileSync(layer, await transparentLike(readFileSync(source)));
      await composite(layer, source, out);
      return { ok: true, message: out };
    }
    const result = await ctx.codex.runNonInteractive(ctx.comicDir, speechPrompt(panel, source, layer));
    if (!existsSync(layer)) {
      return { ok: false, message: `Codex exited ${result.exitCode} without writing ${layer}` };
    }
    await keyAndComposite(layer, source, out);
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
    tweak: async (index) => {
      const layer = join(ctx.comicDir, speechLayerFileName(index));
      await ctx.codex.runInteractive(ctx.comicDir, speechTweakPrompt(layer));
      if (existsSync(layer)) {
        await keyAndComposite(layer, join(ctx.comicDir, characterFileName(index)), join(ctx.comicDir, speechFileName(index)));
      }
    },
    exists: (index) => existsSync(join(ctx.comicDir, speechFileName(index))),
  });
  if (!done) return ctx.status;
  return {
    ...ctx.status,
    stage: SPEECH_STAGE + 1,
    completed: [...new Set([...ctx.status.completed, SPEECH_STAGE])],
  };
};
