import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadPanels, type Panel } from '../panels';
import { backgroundFileName, panelPixelSize, tweakPrompt } from './background';
import { characterDescription } from './character_references';
import { reviewPanels, type PanelResult } from './review';
import { KEY_COLOR_HEX, keyAndComposite, transparentLike } from './layers';
import { enforceStyle, ensureStyle, stylePrompt } from './style';
import type { StageContext, StageHandler } from './index';

export const CHARACTER_STAGE = 5;

export function characterFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_background_and_character.png`;
}

export function characterLayerFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_character.png`;
}

export function foregroundMaskFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_foreground_mask.png`;
}

/** Codex prompt for a black/white mask of the background objects that sit in front of the characters. */
export function foregroundMaskPrompt(panel: Panel, background: string, destination: string): string {
  const { width, height } = panelPixelSize(panel);
  return [
    `Look at the comic background image ${background}. Draw a ${width}x${height} pixel greyscale mask of the same scene: pure white where these objects are, which stand in front of the characters: ${panel.background.foreground!.trim()}.`,
    'Everything else must be pure black. Use hard edges that follow the objects exactly; no gradients, no other content.',
    `Store the result as a PNG in ${destination}.`,
  ].join('\n');
}

/** Codex prompt drawing only the panel's characters (no background, no speech) on a flat key colour. */
export function characterPrompt(
  panel: Panel, background: string, destination: string, resolveSheet: (sheet: string) => string,
): string {
  const { width, height } = panelPixelSize(panel);
  const cast = panel.characters.filter((c) => c.character.trim());
  const lines = cast.map((c) => `- ${characterDescription(c, resolveSheet)}`).join('\n');
  return [
    `Draw only the following characters, at the positions and scale they belong in the comic background image ${background}, as a ${width}x${height} pixel image (the same size as that background).`,
    `Draw no background at all: fill everything that is not a character with one flat, uniform ${KEY_COLOR_HEX} (pure magenta) colour, with no gradients, shadows or texture on it. Do not use that colour anywhere in the characters.`,
    "Use each listed reference sheet for the character's design.",
    lines,
    'Do not include any speech bubbles, dialogue, captions or other text in the image.',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

/** Browser prompt: a complete scene (background plus characters), published as-is rather than keyed. */
export function characterScenePrompt(
  panel: Panel, background: string, destination: string, resolveSheet: (sheet: string) => string, current?: string,
): string {
  const { width, height } = panelPixelSize(panel);
  const cast = panel.characters.filter((c) => c.character.trim());
  const lines = cast.map((c) => `- ${characterDescription(c, resolveSheet)}`).join('\n');
  return [
    `Create a full scene containing the following characters, at the positions and scale they belong in the comic background image ${background}, as a ${width}x${height} pixel image (the same size as that background).`,
    'Retain the scene background, held objects and contact shadows.',
    "Use each listed reference sheet for the character's design.",
    lines,
    'Do not include any speech bubbles, dialogue, captions or other text in the image.',
    current ? `A previous version of this scene exists at ${current}. Use it as context for the composition, but do not modify it; write the new image to the destination below.` : '',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

/** Codex prompt for tweaking the character layer, which is keyed back to transparency afterwards. */
export function characterTweakPrompt(layerPath: string, panel?: Panel): string {
  return `${tweakPrompt(layerPath, panel)} The image contains only the characters on a flat ${KEY_COLOR_HEX} (pure magenta) background; keep it that way, with no other background, and keep that colour out of the characters.`;
}

export const characterStage: StageHandler = async (ctx: StageContext) => {
  // comic_src/NNN_name -> repo root
  const repoRoot = dirname(dirname(ctx.comicDir));
  const sheetPath = (sheet: string) => resolve(repoRoot, 'agent_docs', 'comic_notes', 'reference_images', sheet);
  const loadCurrent = () => loadPanels(readFileSync(join(ctx.comicDir, 'panels.json'), 'utf8'));

  const generate = async (index: number): Promise<PanelResult> => {
    let panel: Panel;
    try {
      panel = loadCurrent().panels[index];
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    if (!panel) return { ok: false, message: `panels.json has no panel ${index}` };
    const background = join(ctx.comicDir, backgroundFileName(index));
    if (!existsSync(background)) return { ok: false, message: `background image not found: ${background}` };
    const composite = join(ctx.comicDir, characterFileName(index));
    const destination = join(ctx.comicDir, characterLayerFileName(index));
    rmSync(destination, { force: true });
    rmSync(composite, { force: true });
    const mask = join(ctx.comicDir, foregroundMaskFileName(index));
    rmSync(mask, { force: true });
    if (!panel.characters.some((c) => c.character.trim())) {
      writeFileSync(destination, await transparentLike(readFileSync(background)));
      await keyAndComposite(destination, background, composite);
      return { ok: true, message: composite };
    }
    if (panel.background.foreground?.trim()) {
      const made = await ctx.codex.runNonInteractive(ctx.comicDir, foregroundMaskPrompt(panel, background, mask));
      if (!existsSync(mask)) return { ok: false, message: `Codex exited ${made.exitCode} without writing ${mask}` };
    }
    if (!panel.style) {
      await ensureStyle(ctx, index);
      panel = loadCurrent().panels[index];
    }
    const result = await ctx.codex.runNonInteractive(ctx.comicDir, characterPrompt(panel, background, destination, sheetPath), { generates: destination });
    if (!existsSync(destination)) {
      return { ok: false, message: `Codex exited ${result.exitCode} without writing ${destination}` };
    }
    const failure = await enforceStyle(ctx, panel, destination);
    if (failure) return { ok: false, message: failure };
    await keyAndComposite(destination, background, composite, mask);
    return { ok: true, message: composite };
  };

  const done = await reviewPanels(ctx, CHARACTER_STAGE, {
    label: 'Character image',
    panelCount: loadCurrent().panels.length,
    generate,
    tweak: async (index) => {
      const layer = join(ctx.comicDir, characterLayerFileName(index));
      await ctx.codex.runInteractive(ctx.comicDir, characterTweakPrompt(layer, loadCurrent().panels[index]));
      if (existsSync(layer)) {
        await keyAndComposite(layer, join(ctx.comicDir, backgroundFileName(index)), join(ctx.comicDir, characterFileName(index)), join(ctx.comicDir, foregroundMaskFileName(index)));
      }
    },
    exists: (index) => existsSync(join(ctx.comicDir, characterFileName(index))),
  });
  if (!done) return ctx.status;
  return {
    ...ctx.status,
    stage: CHARACTER_STAGE + 1,
    completed: [...new Set([...ctx.status.completed, CHARACTER_STAGE])],
  };
};
