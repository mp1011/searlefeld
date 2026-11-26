import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseOption } from '../menu';
import type { Panel } from '../panels';
import type { StageContext } from './index';

/** Prompt line for the panel's style; inked is the default look and needs none. */
export function stylePrompt(panel: Panel): string | undefined {
  if (panel.style !== 'sketch') return undefined;
  return 'Render this in a rough "sketch" style: simple line shapes that focus on form, omitting fine detail, texture and shading. '
    + 'Sizes, positions and angles of every character and object must stay 100% faithful to the description; only the detail is reduced. '
    + 'Apply the sketch style to the entire image, background and characters alike: no colour fills, textures or shading anywhere.';
}

/** Corrective redraw instructions: the source image is left untouched and the sketch is written to `destination`; undefined unless sketch. */
export function restylePrompt(panel: Panel, imagePath: string, destination: string): string | undefined {
  const style = stylePrompt(panel);
  if (!style) return undefined;
  return `Redraw the image ${imagePath} as a sketch, keeping every size, position and angle exactly as they are, without modifying ${imagePath}. ${style} Store the result as a PNG in ${destination}.`;
}

/** Codex prompt asking for a verdict on whether the image really is a sketch. */
export function verifyPrompt(imagePath: string): string {
  return `Open and look at the image ${imagePath} and do not modify it. Is it drawn in a sketch style, i.e. mostly simple outlines and line shapes? `
    + 'Be lenient: rough or wobbly lines, a few light hatch marks, or a faint tint are still a sketch. '
    + 'Answer FAIL only if it is clearly a finished image, such as full colour fills, painted or rendered textures, or heavy shading. '
    + 'Reply with exactly "STYLE: PASS" if it is a sketch, otherwise "STYLE: FAIL".';
}

/**
 * Text-only style verdict: asks Codex to judge whether a sketch panel's image really is a sketch. It never
 * redraws; a corrective redraw is a separate request the user reviews. Returns an error message on a
 * fail; undefined when fine or not sketch.
 */
export async function enforceStyle(ctx: StageContext, panel: Panel, imagePath: string): Promise<string | undefined> {
  if (panel.style !== 'sketch') return undefined;
  // Codex may echo the prompt (which names both verdicts), so only the final line counts.
  const lines = (await ctx.codex.runNonInteractive(ctx.comicDir, verifyPrompt(imagePath))).output.trim().split(/\r?\n/);
  if (/^STYLE:\s*PASS$/i.test(lines[lines.length - 1].trim())) return undefined;
  return `${imagePath} is not in sketch style`;
}

/** Asks sketch or inked for a panel with no style yet, saving the answer to panels.json. */
export async function ensureStyle(ctx: StageContext, index: number): Promise<void> {
  const file = join(ctx.comicDir, 'panels.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const panel = data.panels?.[index];
  if (!panel || panel.style) return;
  const choice = await chooseOption(ctx.ask, `Panel ${index}: how should it be rendered?`, [
    'Inked (finished look)',
    'Sketch (shapes and layout only, no fine detail)',
  ]);
  panel.style = choice === 1 ? 'sketch' : 'inked';
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}
