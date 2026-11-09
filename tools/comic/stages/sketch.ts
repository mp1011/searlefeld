import type { Panel } from '../panels';
import { panelPixelSize } from './background';
import { characterDescription } from './character_references';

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
