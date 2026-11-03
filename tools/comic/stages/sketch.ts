import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadPanels, type Panel } from '../panels';
import { chooseOption } from '../menu';
import { panelPixelSize } from './background';
import { characterDescription } from './character_references';
import type { StageContext } from './index';

/** Whole-panel sketch kept next to the stage images as a reference; never stitched. */
export function sketchFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_sketch.png`;
}

/** Codex prompt for an early, rough version of the entire panel (background, characters, speech). */
export function sketchPrompt(panel: Panel, destination: string, resolveSheet: (sheet: string) => string): string {
  const { width, height } = panelPixelSize(panel);
  const bg = panel.background;
  const cast = panel.characters.filter((c) => c.character.trim());
  const dialogue = cast.filter((c) => c.dialogue.trim()).map((c) => `- ${c.character.trim()}: "${c.dialogue.trim()}"`);
  return [
    `Draw a rough "sketch" of an entire comic panel as a ${width}x${height} pixel image: background, characters and speech bubbles together.`,
    'Use simple line shapes that focus on form, omitting fine detail, texture and shading. Sizes, positions and angles of every character and object must be 100% faithful to the description; only the detail is reduced.',
    `Background: ${bg.description.trim() || '(see reference)'}${bg.reference?.trim() ? ` (reference image: ${bg.reference.trim()})` : ''}`,
    cast.length ? 'Characters:' : undefined,
    ...cast.map((c) => `- ${characterDescription(c, resolveSheet)}`),
    dialogue.length ? 'Speech bubbles, each pointing at its speaker, with the text spelled exactly:' : undefined,
    ...dialogue,
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

export type SketchStage = 'background' | 'character' | 'speech';

/** Sketch of just what one stage adds; coexists with the whole-panel `NN_sketch.png`. */
export function stageSketchFileName(index: number, stage: SketchStage): string {
  return `${String(index).padStart(2, '0')}_${stage}_sketch.png`;
}

/**
 * Rough sketch limited to a stage's content: background = the room only; character = room plus characters,
 * no speech; speech = the whole panel.
 */
export function stageSketchPrompt(panel: Panel, stage: SketchStage, destination: string, resolveSheet: (sheet: string) => string): string {
  if (stage === 'speech') return sketchPrompt(panel, destination, resolveSheet);
  const { width, height } = panelPixelSize(panel);
  const bg = panel.background;
  const cast = stage === 'character' ? panel.characters.filter((c) => c.character.trim()) : [];
  return [
    `Draw a rough "sketch" of ${stage === 'background' ? 'only the background (the room, with no characters and no speech bubbles)' : 'the background and characters (no speech bubbles)'} of a comic panel as a ${width}x${height} pixel image.`,
    'Use simple line shapes that focus on form, omitting fine detail, texture and shading. Sizes, positions and angles of every character and object must be 100% faithful to the description; only the detail is reduced.',
    `Background: ${bg.description.trim() || '(see reference)'}${bg.reference?.trim() ? ` (reference image: ${bg.reference.trim()})` : ''}`,
    cast.length ? 'Characters:' : undefined,
    ...cast.map((c) => `- ${characterDescription(c, resolveSheet)}`),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

export function sketchTweakPrompt(sketchPath: string): string {
  return `Work with the user to adjust the rough panel sketch ${sketchPath}. The user will specify what they want to change. Keep it a rough sketch. Save the edited image over the same path.`;
}

/**
 * Before a panel is generated, offers a whole-panel sketch from panels.json. The user may tweak it,
 * edit panels.json and regenerate, accept it (kept as a reference) or reject it (deleted).
 * Skipped when a sketch already exists. Either way the caller carries on with normal generation.
 */
export async function offerPanelSketch(ctx: StageContext, index: number): Promise<void> {
  const sketch = join(ctx.comicDir, sketchFileName(index));
  if (existsSync(sketch)) return;
  if (!/^y/i.test((await ctx.ask(`Panel ${index}: generate whole panel sketch? (y/n) `)).trim())) return;
  const repoRoot = dirname(dirname(ctx.comicDir));
  const sheetPath = (sheet: string) => resolve(repoRoot, 'agent_docs', 'comic_notes', 'reference_images', sheet);
  const current = () => loadPanels(readFileSync(join(ctx.comicDir, 'panels.json'), 'utf8')).panels[index];

  let needsGeneration = true;
  for (;;) {
    if (needsGeneration) {
      rmSync(sketch, { force: true });
      const result = await ctx.codex.runNonInteractive(ctx.comicDir, sketchPrompt(current(), sketch, sheetPath), { generates: sketch });
      if (!existsSync(sketch)) {
        ctx.log(`Codex exited ${result.exitCode} without writing ${sketch}`);
        return;
      }
      ctx.log(`Sketch ${sketch} created.`);
      needsGeneration = false;
    }
    const choice = await chooseOption(ctx.ask, 'What next with the sketch?', [
      'Accept the sketch (keep it as a reference) and continue',
      'Reject the sketch and continue',
      'Tweak the sketch with a prompt (interactive session)',
      'Edit panels.json and re-generate the sketch',
    ]);
    if (choice === 0) return;
    if (choice === 1) return void rmSync(sketch, { force: true });
    if (choice === 2) {
      await ctx.codex.runInteractive(ctx.comicDir, sketchTweakPrompt(sketch));
    } else {
      await ctx.ask('Press Enter once panels.json is updated. ');
      needsGeneration = true;
    }
  }
}
