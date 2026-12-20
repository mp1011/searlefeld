import { effectiveBackgroundName } from '../adjustedBackground';
import { copyFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { loadPanels, type Panel } from '../panels';
import { panelPixelSize, tweakPrompt } from './background';
import { characterDescription, characterReference } from './character_references';
import { reviewPanels, type PanelResult } from './review';
import { KEY_COLOR_HEX, decodeStrict, keyAndComposite, transparentLike } from './layers';
import { cliRequestFields } from '../cliRequest';
import { readPending, reviewAndGenerate, type CliOperation, type CliOutcome } from '../cliReview';
import { writeFileAtomic } from '../fsutil';
import { preparePanelDetail, watchArtwork } from '../detailStrip';
import { candidateTweakPrompt } from '../editor/tweak';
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

/** Reviewed tweak request for the character layer: the layer is edited as a copy and keyed back to transparency after publication. */
export function characterTweakRequestPrompt(layerCopy: string, destination: string, layer: string, request: string): string {
  return `${candidateTweakPrompt(undefined, layerCopy, destination, request, layer)} The image contains only the characters on a flat ${KEY_COLOR_HEX} (pure magenta) background; keep it that way, with no other background, and keep that colour out of the characters.`;
}

export const characterStage: StageHandler = async (ctx: StageContext) => {
  // comic_src/NNN_name -> repo root
  const repoRoot = dirname(dirname(ctx.comicDir));
  const sheetPath = (sheet: string) => resolve(repoRoot, 'agent_docs', 'comic_notes', 'reference_images', sheet);
  const loadCurrent = () => loadPanels(readFileSync(join(ctx.comicDir, 'panels.json'), 'utf8'));
  const num = (index: number) => String(index).padStart(2, '0');
  const saveComposite = async (index: number, layer: string, background: string, mask?: string) => {
    const dir = ctx.comicDir;
    const name = characterFileName(index);
    const check = watchArtwork(dir, ['panels.json', effectiveBackgroundName(ctx.comicDir, index), name]);
    const temp = join(dir, `${randomUUID()}.cli-composite.png`);
    try {
      await keyAndComposite(layer, background, temp, mask);
      const bytes = readFileSync(temp);
      const publishDetail = await preparePanelDetail(dir, index, bytes);
      check();
      publishDetail();
      writeFileAtomic(join(dir, name), bytes);
    } finally {
      rmSync(temp, { force: true });
    }
  };

  /** Every image run waits for its own explicit review; a validated result is returned for publication. */
  const reviewed = async (key: string, build: () => Promise<CliOperation | undefined>): Promise<{ bytes: Buffer; complete: () => void } | string> => {
    const outcome: CliOutcome = await reviewAndGenerate(ctx, build, key);
    if (outcome.status !== 'generated') return outcome.message;
    const bytes = readFileSync(outcome.destination);
    try { await decodeStrict(bytes); } catch (e) {
      rmSync(outcome.destination, { force: true });
      return `The generated image is not a usable PNG (${(e as Error).message}); existing artwork is unchanged and the review is still pending.`;
    }
    try { outcome.assertCurrent(); } catch (e) { return (e as Error).message; }
    return { bytes, complete: outcome.complete };
  };

  const generate = async (index: number): Promise<PanelResult> => {
    let panel: Panel;
    try {
      panel = loadCurrent().panels[index];
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    if (!panel) return { ok: false, message: `panels.json has no panel ${index}` };
    const background = join(ctx.comicDir, effectiveBackgroundName(ctx.comicDir, index));
    if (!existsSync(background)) return { ok: false, message: `background image not found: ${background}` };
    const composite = join(ctx.comicDir, characterFileName(index));
    const destination = join(ctx.comicDir, characterLayerFileName(index));
    const mask = join(ctx.comicDir, foregroundMaskFileName(index));
    if (!panel.characters.some((c) => c.character.trim())) {
      // Mechanical: a transparent layer over the background, no image generation.
      rmSync(mask, { force: true });
      writeFileSync(destination, await transparentLike(readFileSync(background)));
      await saveComposite(index, destination, background);
      return { ok: true, message: composite };
    }
    if (!panel.style) {
      await ensureStyle(ctx, index);
      panel = loadCurrent().panels[index];
    }
    const hasForeground = !!panel.background.foreground?.trim();
    const maskKey = `mask-${num(index)}`;
    const restyleKey = `restyle-${num(index)}`;
    const restyle = async (failure?: string): Promise<string | undefined> => {
      const corrected = await reviewed(restyleKey, async () => {
        const copy = join(ctx.comicDir, `${randomUUID()}.cli-input.png`), temp = join(ctx.comicDir, `${randomUUID()}.cli-restyle.png`);
        copyFileSync(destination, copy);
        return {
          key: restyleKey, title: `Corrective sketch redraw for panel ${index}`, destination: temp,
          request: cliRequestFields(ctx.comicDir, index, 'tweak', 'character layer', `Redraw this image as a sketch, keeping every size, position and angle exactly as they are. ${stylePrompt(panel)} Keep the flat ${KEY_COLOR_HEX} (pure magenta) background.`), inputs: [{ path: copy, role: 'image to redraw as a sketch' }],
          temporaryInputs: [copy], contextFiles: ['panels.json', characterLayerFileName(index)], target: characterLayerFileName(index),
        };
      });
      if (typeof corrected === 'string') return failure ? `${failure}. ${corrected}` : corrected;
      writeFileAtomic(destination, corrected.bytes);
      corrected.complete();
      const verdict = await enforceStyle(ctx, panel, destination);
      return verdict ? `${verdict} after the reviewed redraw` : undefined;
    };
    if (readPending(ctx.comicDir, restyleKey)) {
      const failure = await restyle();
      if (failure) return { ok: false, message: failure };
      await saveComposite(index, destination, background, hasForeground ? mask : undefined);
      return { ok: true, message: composite };
    }
    if (hasForeground && (!existsSync(mask) || statSync(mask).mtimeMs < statSync(background).mtimeMs || existsSync(join(ctx.comicDir, 'cli-review', `${maskKey}.json`)))) {
      const made = await reviewed(maskKey, async () => {
        const temp = join(ctx.comicDir, `${randomUUID()}.cli-mask.png`);
        return {
          key: maskKey, title: `Foreground mask for panel ${index}`, destination: temp,
          request: cliRequestFields(ctx.comicDir, index, 'mask', panel.background.foreground!.trim(), ''), inputs: [{ path: background, role: 'background image' }],
          temporaryInputs: [], contextFiles: ['panels.json', effectiveBackgroundName(ctx.comicDir, index)],
        };
      });
      if (typeof made === 'string') return { ok: false, message: made };
      writeFileAtomic(mask, made.bytes);
      made.complete();
    }
    const rendered = await reviewed(`render-${num(index)}`, async () => {
      const temp = join(ctx.comicDir, `${randomUUID()}.cli-render.png`);
      const inputs = [{ path: background, role: 'background image (scene, positions and scale)' }];
      for (const c of panel.characters.filter((c) => c.character.trim())) {
        const sheet = characterReference(c.character)?.sheet;
        if (sheet) inputs.push({ path: sheetPath(sheet), role: 'character identity reference sheet' });
      }
      const request = cliRequestFields(ctx.comicDir, index, 'render', 'characters', `Draw only the characters, in the positions and scale they have in the background image, on a flat ${KEY_COLOR_HEX} (pure magenta) background with no scene. Keep that colour out of the characters. Retain held objects and contact shadows.`);
      return {
        key: `render-${num(index)}`, title: `Character layer for panel ${index}`, destination: temp, request, inputs, temporaryInputs: [],
        contextFiles: ['panels.json', effectiveBackgroundName(ctx.comicDir, index), ...(hasForeground ? [foregroundMaskFileName(index)] : [])],
      };
    });
    if (typeof rendered === 'string') return { ok: false, message: rendered };
    writeFileAtomic(destination, rendered.bytes);
    rendered.complete();
    const failure = await enforceStyle(ctx, panel, destination);
    if (failure) {
      // The verdict is text-only; a corrective redraw is its own request that waits for review and submission.
      ctx.log(`${failure}; preparing a corrective redraw for review. The current image is kept.`);
      const correctionFailure = await restyle(failure);
      if (correctionFailure) return { ok: false, message: correctionFailure };
    }
    await saveComposite(index, destination, background, hasForeground ? mask : undefined);
    return { ok: true, message: composite };
  };

  const done = await reviewPanels(ctx, CHARACTER_STAGE, {
    label: 'Character image',
    panelCount: loadCurrent().panels.length,
    generate,
    tweakLabel: () => 'Tweak the character layer with a described change (prepared, then reviewed in the browser before generation)',
    tweak: async (index) => {
      const layer = join(ctx.comicDir, characterLayerFileName(index));
      if (!existsSync(layer)) { ctx.log(`Panel ${index} has no character layer to tweak.`); return; }
      const key = `tweak-${num(index)}`;
      const outcome = await reviewed(key, async () => {
        const request = (await ctx.ask('Describe the change you want to the character layer (empty to cancel): ')).trim();
        if (!request) return undefined;
        const copy = join(ctx.comicDir, `${randomUUID()}.cli-input.png`), temp = join(ctx.comicDir, `${randomUUID()}.cli-tweak.png`);
        copyFileSync(layer, copy);
        const style = stylePrompt(loadCurrent().panels[index]);
        return {
          key, title: `Character layer tweak for panel ${index}`, destination: temp,
          request: cliRequestFields(ctx.comicDir, index, 'tweak', 'character layer', `${request} The image contains only the characters on a flat ${KEY_COLOR_HEX} (pure magenta) background; keep it that way, with no other background, and keep that colour out of the characters.${style ? ` The image must stay in this style: ${style}` : ''}`),
          inputs: [{ path: copy, role: 'edit target: current character layer (flat magenta background)' }],
          temporaryInputs: [copy], contextFiles: ['panels.json', characterLayerFileName(index), effectiveBackgroundName(ctx.comicDir, index)],
        };
      });
      if (typeof outcome === 'string') { ctx.log(outcome); return; }
      writeFileAtomic(layer, outcome.bytes);
      outcome.complete();
      const mask = join(ctx.comicDir, foregroundMaskFileName(index));
      await saveComposite(index, layer, join(ctx.comicDir, effectiveBackgroundName(ctx.comicDir, index)), loadCurrent().panels[index].background.foreground?.trim() ? mask : undefined);
    },
    exists: (index) => !['mask', 'render', 'restyle'].some(step => readPending(ctx.comicDir, `${step}-${num(index)}`)) && existsSync(join(ctx.comicDir, characterFileName(index))),
  });
  if (!done) return ctx.status;
  return {
    ...ctx.status,
    stage: CHARACTER_STAGE + 1,
    completed: [...new Set([...ctx.status.completed, CHARACTER_STAGE])],
  };
};
