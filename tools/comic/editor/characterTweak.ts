import { effectiveBackgroundName } from '../adjustedBackground';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { loadPanels, type Panel } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize } from '../stages/background';
import { characterDescription } from '../stages/character_references';
import { stylePrompt } from '../stages/style';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { listLayers } from './layerStore';
import { sourceLayerDir } from './layerExtract';
import { readBackgroundRecord } from './backgroundCrop';
import { extractedPlacement, guideImageName, preparePlacement } from './characterGuide';
import { mismatchImageName, onepassPrompt, prepareOnepass, SizeMismatchError, sourceImagePath, type OnepassPlan } from './characterOnepass';
import { frontLayerPaths, overlayComposite } from './extractCharacter';
import { extractedImageName, onepassImageName, overlayImageName, readCharacterRecord } from './characterStore';
import { contextDigests } from './promptReview';

/** Prompt to revise the transparent extracted image alone: no scene or background context is given. */
export function extractedTweakPrompt(panel: Panel, characterIndex: number, width: number, height: number, previous: string, destination: string, resolveSheet: (sheet: string) => string, tweak: string, placement = ''): string {
  return [
    `Revise the transparent character image ${previous} (a ${width}x${height} pixel PNG). It shows the character ${characterDescription(panel.characters[characterIndex], resolveSheet)}, with their cast shadows and environmental deformations, on a fully transparent background.`,
    'Use the reference sheet(s) above for identity and colours.',
    `Apply this change (a JSON string describing only the wanted visual result): ${JSON.stringify(tweak.trim())}`,
    placement,
    `Produce a ${width}x${height} pixel PNG (the same size) with an alpha channel. Everything except the character, their shadows and deformations must stay fully transparent. Keep everything not mentioned in the change as drawn, in the same position.`,
    'Use image generation. Do not paste or composite pixels with code or an image editor. Include no background, speech bubbles or text.',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

async function hasTransparency(image: Buffer): Promise<boolean> {
  const { data } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let k = 3; k < data.length; k += 4) if (data[k] < 255) return true;
  return false;
}

/**
 * Local ingredients for revising the character's current Render-phase image. The one-pass image is redrawn using the previous version as context;
 * the extracted image is edited alone. The generation agent runs only after prompt review; nothing is published here.
 */
export async function prepareTweak(root: string, comic: string, panelNumber: number, charIndex: number, tweak: string, legacyPrompt = false): Promise<OnepassPlan> {
  root = resolve(root);
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  if (!tweak.trim()) throw new PanelError('Enter a tweak prompt.', 400);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  if (panel.characters[charIndex].overlayOnly) throw new PanelError('This character is marked Overlay Only.', 422);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is not in the Render phase.', 409);
  const extractedBranch = entry.image === 'extracted';
  const currentName = extractedBranch ? extractedImageName(i, name) : onepassImageName(i, name);
  const current = join(dir, currentName);
  if (!existsSync(current)) throw new PanelError('Render the character before tweaking it.', 409);
  // Revising the one-pass image renders the shared template (Revision section, previous image attached). The CLI keeps its prose until it moves over.
  if (!extractedBranch && !legacyPrompt) {
    return prepareOnepass(root, comic, panelNumber, charIndex, tweak, { current });
  }
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const size = panelPixelSize(panel);
  const temp = join(dir, `${randomUUID()}.tweak.png`), previous = join(dir, `${randomUUID()}.previous.png`), sourceCopy = join(dir, `${randomUUID()}.source.png`);
  const temporaryInputs = [previous];
  const inputs: OnepassPlan['inputs'] = [{ path: previous, role: 'edit target: previous character image' }];
  const resolveSheet = (sheet: string) => {
    const path = confined(references, sheet) ?? resolve(references, sheet);
    inputs.push({ path, role: 'character identity reference' });
    return path;
  };
  const pad = String(i).padStart(2, '0');
  try {
    const watched = ['panels.json', 'status.json', `${pad}_character.json`, `${pad}_measure.json`, 'stage-references.json', currentName, effectiveBackgroundName(dir, i)];
    writeFileAtomic(previous, readFileSync(current));
    let prompt: string;
    if (extractedBranch) {
      watched.push(sourceImagePath(dir, i, panel.characters, charIndex).slice(dir.length + 1));
      prompt = extractedTweakPrompt(panel, charIndex, size.width, size.height, previous, temp, resolveSheet, tweak, extractedPlacement(root, dir, i, panel.characters, name, size, entry.transform?.scale ?? 1));
    } else {
      if (!existsSync(join(dir, effectiveBackgroundName(dir, i)))) throw new PanelError('Generate a background first.', 409);
      const source = sourceImagePath(dir, i, panel.characters, charIndex);
      watched.push(source.slice(dir.length + 1));
      writeFileAtomic(sourceCopy, readFileSync(source));
      temporaryInputs.push(sourceCopy);
      inputs.push({ path: sourceCopy, role: 'source scene' });
      const record = readBackgroundRecord(dir, i);
      const front = record ? listLayers(root, record.source).filter(l => entry.layerOrder > 0 && l.order > entry.layerOrder)
        .map(l => ({ name: l.name, order: l.order, path: join(sourceLayerDir(root, record.source), `${l.slug}.png`) })) : [];
      for (const l of front) inputs.push({ path: l.path, role: `foreground occlusion layer: ${l.name}` });
      const placement = await preparePlacement(root, dir, i, panel.characters, name, size, join(dir, effectiveBackgroundName(dir, i)));
      if (placement) inputs.push({ path: join(dir, guideImageName(i, name)), role: 'placement and size guide' });
      prompt = onepassPrompt(panel, charIndex, entry, sourceCopy, front, temp, resolveSheet, '', placement)
        .replace(/\nStore the result as a PNG in /, `\nThe current version of this character's image, for context, is ${previous}. Redraw it as a revised version of that image with this change (a JSON string describing only the wanted visual result): ${JSON.stringify(tweak.trim())}\nStore the result as a PNG in `);
    }
    return { prompt, destination: temp, temporaryInputs, inputs, context: contextDigests(dir, watched) };
  } catch (error) { for (const f of temporaryInputs) rmSync(f, { force: true }); throw error; }
}

/** Checks the size of a generated tweak (holding a wrong-sized one) and publishes it. */
export async function publishTweak(root: string, comic: string, panelNumber: number, charIndex: number, temp: string): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel?.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  if (!existsSync(temp)) throw new Error('The agent did not write the tweaked image.');
  const generated = readFileSync(temp), size = panelPixelSize(panel);
  const meta = await sharp(generated).metadata();
  const heldName = mismatchImageName(i, name);
  if (meta.width !== size.width || meta.height !== size.height) {
    writeFileAtomic(join(dir, heldName), generated);
    throw new SizeMismatchError({ width: meta.width ?? 0, height: meta.height ?? 0 }, size, heldName);
  }
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  await publishTweaked(root, dir, i, count, charIndex, entry, generated);
  rmSync(join(dir, heldName), { force: true });
}

/** Tweaks the character's current Render-phase image without review (CLI path). Any failure leaves earlier files unchanged. */
export async function tweakCharacterImage(root: string, comic: string, panelNumber: number, charIndex: number, codex: Codex, tweak: string): Promise<void> {
  const plan = await prepareTweak(root, comic, panelNumber, charIndex, tweak, true);
  try {
    const result = await codex.runNonInteractive(confined(join(root, COMIC_SRC_DIR), comic)!, plan.prompt, { generates: plan.destination });
    if (result.exitCode !== 0) throw new Error(`Tweak failed (exit ${result.exitCode}): ${result.output}`);
    await publishTweak(root, comic, panelNumber, charIndex, plan.destination);
  } finally { for (const f of [...plan.temporaryInputs, plan.destination]) rmSync(f, { force: true }); }
}

/** Checks and publishes a tweaked image of the right size, rebuilding the overlay for the extracted branch. */
async function publishTweaked(root: string, dir: string, i: number, count: number, charIndex: number, entry: { image?: string; layerOrder: number; transform?: any }, generated: Buffer, assertCurrent?: () => void): Promise<void> {
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  const name = panel.characters[charIndex].character;
  const extractedBranch = entry.image === 'extracted';
  const current = join(dir, extractedBranch ? extractedImageName(i, name) : onepassImageName(i, name));
  if (extractedBranch && !await hasTransparency(generated)) throw new Error('The tweaked image has no transparency: the character was not kept separate from the background.');
  let overlay: Buffer | undefined;
  if (extractedBranch) {
    const temp = join(dir, `${randomUUID()}.publish.png`);
    try {
      writeFileAtomic(temp, generated);
      overlay = await overlayComposite(sourceImagePath(dir, i, panel.characters, charIndex), temp, frontLayerPaths(root, dir, i, entry.layerOrder), entry.transform, readBackgroundRecord(dir, i)?.region);
    } finally { rmSync(temp, { force: true }); }
  }
  const latest = readCharacterRecord(dir, i, count).characters[charIndex];
  if (latest.stage !== 'render' || latest.image !== entry.image) throw new Error('The character changed during the tweak. Retry.');
  assertCurrent?.();
  writeFileAtomic(current, generated);
  if (overlay) writeFileAtomic(join(dir, overlayImageName(i, name)), overlay);
}

/** Publishes the held wrong-sized tweak, either resized to the panel size or exactly as rendered. */
export async function resolveTweakMismatch(root: string, comic: string, panelNumber: number, charIndex: number, choice: 'resize' | 'accept', assertCurrent?: () => void): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const held = join(dir, mismatchImageName(i, name));
  if (!existsSync(held)) throw new PanelError('There is no held image to resolve.', 409);
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('The character left the Render phase. Retry the tweak.', 409);
  const size = panelPixelSize(panel);
  const bytes = choice === 'resize' ? await sharp(readFileSync(held)).resize(size.width, size.height, { fit: 'fill' }).png().toBuffer() : readFileSync(held);
  await publishTweaked(root, dir, i, count, charIndex, entry, bytes, assertCurrent);
  rmSync(held, { force: true });
}
