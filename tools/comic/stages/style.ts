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

/** Redraws an existing image in the sketch style in place (layout untouched); undefined unless sketch. */
export function restylePrompt(panel: Panel, imagePath: string): string | undefined {
  const style = stylePrompt(panel);
  if (!style) return undefined;
  return `Redraw the image ${imagePath} as a sketch, keeping every size, position and angle exactly as they are. ${style} Save the result over the same path.`;
}

/** Codex prompt asking for a verdict on whether the image really is a sketch. */
export function verifyPrompt(imagePath: string): string {
  return `Open and look at the image ${imagePath} and do not modify it. Is it drawn in a sketch style, i.e. mostly simple outlines and line shapes? `
    + 'Be lenient: rough or wobbly lines, a few light hatch marks, or a faint tint are still a sketch. '
    + 'Answer FAIL only if it is clearly a finished image, such as full colour fills, painted or rendered textures, or heavy shading. '
    + 'Reply with exactly "STYLE: PASS" if it is a sketch, otherwise "STYLE: FAIL".';
}

/**
 * Makes sure a sketch panel's image really is a sketch: asks Codex to judge it, redraws once on a
 * fail, and judges again. Returns an error message if it still fails; undefined when fine or not sketch.
 */
export async function enforceStyle(ctx: StageContext, panel: Panel, imagePath: string): Promise<string | undefined> {
  if (panel.style !== 'sketch') return undefined;
  // Codex may echo the prompt (which names both verdicts), so only the final line counts.
  const passes = async () => {
    const lines = (await ctx.codex.runNonInteractive(ctx.comicDir, verifyPrompt(imagePath))).output.trim().split(/\r?\n/);
    return /^STYLE:\s*PASS$/i.test(lines[lines.length - 1].trim());
  };
  if (await passes()) return undefined;
  ctx.log('Image is not in sketch style; redrawing it.');
  await ctx.codex.runNonInteractive(ctx.comicDir, restylePrompt(panel, imagePath)!);
  if (await passes()) return undefined;
  return `${imagePath} is still not in sketch style after a redraw`;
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
